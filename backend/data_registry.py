from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Iterable

import numpy as np
import pandas as pd


DATA_LINKAGE_VERSION = "synthetic-episode-id-v1"
EXPECTED_RAW_ROWS = 1000
EXPECTED_CKD_ROWS = 920
EXPECTED_REMISSION_ROWS = 900
EXPECTED_DUAL_LINKS = 860
EXPECTED_UNION_LINKS = 960


class DataLinkageError(RuntimeError):
    """Raised when model-ready rows cannot be linked to raw episodes safely."""


@dataclass(frozen=True)
class EpisodeLink:
    raw_index: int
    episode_id: str
    patient_id: str
    ckd_index: int | None
    remission_index: int | None


def _clean_identifier(value: Any, raw_index: int) -> str:
    if value is None or (isinstance(value, float) and np.isnan(value)):
        return f"P{raw_index + 1:04d}"
    if isinstance(value, (float, np.floating)) and float(value).is_integer():
        return str(int(value))
    return str(value)


def _equal(raw_value: Any, cleaned_value: Any) -> bool:
    try:
        return bool(np.isclose(float(raw_value), float(cleaned_value), rtol=0, atol=1e-8))
    except (TypeError, ValueError):
        return str(raw_value).strip() == str(cleaned_value).strip()


def link_model_rows(
    raw: pd.DataFrame,
    cleaned: pd.DataFrame,
    *,
    exclusions: set[str],
    dataset_name: str,
) -> dict[int, int]:
    """Link unique episode IDs and verify the measured values in each match."""
    id_column = "source_episode_id"
    for frame in (raw, cleaned):
        if id_column not in frame or frame[id_column].isna().any() or not frame[id_column].is_unique:
            raise DataLinkageError(f"{dataset_name}: unique source episode IDs are required")

    raw_by_id = dict(zip(raw[id_column], raw.index))
    columns = cleaned.columns.difference(exclusions | {id_column}).tolist()
    if not columns or not set(columns).issubset(raw.columns):
        raise DataLinkageError(f"{dataset_name}: model inputs do not match the source schema")

    linked = {}
    for cleaned_index, source_id in cleaned[id_column].items():
        if source_id not in raw_by_id:
            raise DataLinkageError(f"{dataset_name}: unknown source episode {source_id}")
        raw_index = raw_by_id[source_id]
        for column in columns:
            value = raw.at[raw_index, column]
            if pd.notna(value) and not _equal(value, cleaned.at[cleaned_index, column]):
                raise DataLinkageError(f"{dataset_name}: {column} differs for episode {source_id}")
        linked[int(raw_index)] = int(cleaned_index)
    return linked


def _assert_expected_counts(raw: pd.DataFrame, ckd: pd.DataFrame, remission: pd.DataFrame, ckd_map: dict[int, int], remission_map: dict[int, int]) -> None:
    actual = {
        "raw": len(raw),
        "ckd": len(ckd_map),
        "remission": len(remission_map),
        "dual": len(set(ckd_map) & set(remission_map)),
        "union": len(set(ckd_map) | set(remission_map)),
    }
    expected = {
        "raw": EXPECTED_RAW_ROWS,
        "ckd": EXPECTED_CKD_ROWS,
        "remission": EXPECTED_REMISSION_ROWS,
        "dual": EXPECTED_DUAL_LINKS,
        "union": EXPECTED_UNION_LINKS,
    }
    if len(ckd) != EXPECTED_CKD_ROWS or len(remission) != EXPECTED_REMISSION_ROWS or actual != expected:
        raise DataLinkageError(f"Linkage audit failed: expected {expected}, received {actual}")


def build_episode_registry(raw: pd.DataFrame, ckd: pd.DataFrame, remission: pd.DataFrame) -> tuple[EpisodeLink, ...]:
    ckd_map = link_model_rows(raw, ckd, exclusions={"CKD"}, dataset_name="CKD")
    remission_map = link_model_rows(
        raw,
        remission,
        exclusions={"CR_12_MTH_PRED_10"},
        dataset_name="remission",
    )
    _assert_expected_counts(raw, ckd, remission, ckd_map, remission_map)
    for target, source, cleaned, mapping in (
        ("CKD", "CKD 24 MONTH", ckd, ckd_map),
        ("CR_12_MTH_PRED_10", "CR 12 MTH PRED 10", remission, remission_map),
    ):
        if any(not _equal(raw.at[raw_idx, source], cleaned.at[model_idx, target])
               for raw_idx, model_idx in mapping.items()):
            raise DataLinkageError(f"{target}: synthetic outcome does not match its source episode")

    links = []
    for raw_index, raw_row in raw.iterrows():
        links.append(
            EpisodeLink(
                raw_index=int(raw_index),
                episode_id=raw_row["source_episode_id"],
                patient_id=_clean_identifier(raw_row.get("PATIENT ID"), int(raw_index)),
                ckd_index=ckd_map.get(int(raw_index)),
                remission_index=remission_map.get(int(raw_index)),
            )
        )
    return tuple(links)


def linkage_audit(links: Iterable[EpisodeLink]) -> dict[str, Any]:
    rows = tuple(links)
    ckd = [row for row in rows if row.ckd_index is not None]
    remission = [row for row in rows if row.remission_index is not None]
    dual = [row for row in rows if row.ckd_index is not None and row.remission_index is not None]
    union = [row for row in rows if row.ckd_index is not None or row.remission_index is not None]
    return {
        "status": "verified",
        "version": DATA_LINKAGE_VERSION,
        "rawEpisodes": len(rows),
        "ckdLinked": len(ckd),
        "remissionLinked": len(remission),
        "dualLinked": len(dual),
        "unionLinked": len(union),
        "targetAudit": "verified-synthetic-outcomes",
        "notes": [
            "Model-ready rows are linked by unique synthetic episode IDs.",
            "Synthetic target values match their linked recorded outcomes.",
        ],
    }
