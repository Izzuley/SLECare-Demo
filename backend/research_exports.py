from __future__ import annotations

import csv
import hashlib
import io
import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from .services import (
    COHORT_WORKBOOK,
    MODEL_DIR,
    THRESHOLD_METADATA,
    _episode_registry,
    _patient_rows,
    _raw_df,
    synthetic_evaluation,
)
from .data_registry import DATA_LINKAGE_VERSION, linkage_audit


def _csv_text(rows: list[list[Any]]) -> str:
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerows(rows)
    return buffer.getvalue()


def _table1_csv(raw: pd.DataFrame) -> str:
    rows: list[list[Any]] = [["section", "variable", "level", "value", "available", "missing"]]
    for column in ["AGE AT INDUCTION TX", "CREAT BASELINE", "ALBUMIN BASELINE", "C3 PRE TX", "C4 PRETX", "UPCI PRE TX", "CHRONIC INDEX", "ACTIVE INDEX"]:
        values = pd.to_numeric(raw[column], errors="coerce")
        available = int(values.notna().sum())
        rows.append(
            [
                "continuous",
                column,
                "median [IQR]",
                f"{values.median():.2f} [{values.quantile(.25):.2f}, {values.quantile(.75):.2f}]",
                available,
                int(values.isna().sum()),
            ]
        )
    for column in ["RACE", "GENDER", "CKD 24 MONTH", "CR 12 MTH PRED 10", "RELAPSE WITHIN 12 MONTH"]:
        available = int(raw[column].notna().sum())
        for level, count in raw[column].value_counts(dropna=False).items():
            label = "Missing" if pd.isna(level) else str(level)
            rows.append(["categorical", column, label, int(count), available, int(raw[column].isna().sum())])
    return _csv_text(rows)


def _outcomes_csv(raw: pd.DataFrame) -> str:
    rows: list[list[Any]] = [["outcome", "recorded_value", "count", "denominator", "percent"]]
    for column in ["CKD 24 MONTH", "CR 12 MTH PRED 10", "RELAPSE WITHIN 12 MONTH"]:
        denominator = int(raw[column].notna().sum())
        counts = raw[column].dropna().value_counts()
        for value in sorted(counts.index.tolist(), key=lambda item: str(item)):
            count = counts[value]
            rows.append([column, value, int(count), denominator, round(100 * int(count) / denominator, 1) if denominator else 0])
    return _csv_text(rows)


def _risk_registry_csv() -> str:
    rows: list[list[Any]] = [[
        "episode_id",
        "patient_id",
        "ckd_model_score",
        "ckd_score_band",
        "delayed_remission_model_score",
        "delayed_remission_score_band",
        "review_priority",
        "review_priority_score",
        "review_priority_trigger_outcome",
        "top_local_shap_drivers",
        "threshold_version",
    ]]
    for patient in _patient_rows():
        ckd, remission = patient["prediction"]["outcomes"]
        rows.append([
            patient["episodeId"],
            patient["patientId"],
            ckd["probability"],
            ckd["riskCategory"],
            remission["probability"],
            remission["riskCategory"],
            patient["reviewPriority"]["band"],
            patient["reviewPriority"]["score"],
            patient["reviewPriority"]["triggerOutcome"],
            patient["reviewPriority"]["mainReason"],
            THRESHOLD_METADATA["version"],
        ])
    return _csv_text(rows)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def build_research_bundle() -> io.BytesIO:
    raw = _raw_df()
    generated_at = datetime.now(timezone.utc).isoformat()
    audit = linkage_audit(_episode_registry())
    evaluation = synthetic_evaluation()
    manifest = {
        "schemaVersion": "1.1",
        "dataSource": "synthetic_demo",
        "generatedAt": generated_at,
        "dataLinkageVersion": DATA_LINKAGE_VERSION,
        "thresholdMetadata": THRESHOLD_METADATA,
        "linkageAudit": audit,
        "syntheticEvaluation": evaluation,
        "artifacts": {
            "rawWorkbookSha256": _sha256(COHORT_WORKBOOK),
            "ckdModelSha256": _sha256(MODEL_DIR / "catboost_ckd_model.pkl"),
            "remissionModelSha256": _sha256(MODEL_DIR / "catboost_remission_model.pkl"),
        },
    }
    rankings = [
        f'{model["outcome"]}: {", ".join(model["topShapFeatures"])}'
        for model in evaluation["models"]
    ]
    shap_text = "Global SHAP rankings on the synthetic holdout\n\n" + "\n".join(rankings) + "\n"
    limitations = (
        "Methods and limitations\n\n"
        "This export contains generated demo episodes. Both CatBoost models were trained on synthetic data. Their scores are not calibrated "
        "patient outcome probabilities and have not been independently clinically validated. Low/Moderate/High are "
        "prototype score bands (<0.30, 0.30-<0.70, >=0.70). "
        "CKD and delayed-remission score bands are separate outcome classifications. Review priority is only an "
        "operational queue-ordering signal derived from the worse outcome band, not a third clinical prediction. "
        "Model-ready rows were linked to synthetic episodes by unique episode ID. "
        "Both models were evaluated on 180 fictional patients held out together with their repeat episodes. "
        "The models predict 24-month CKD and 12-month delayed remission as their positive classes. "
        "Each synthetic label was checked against its linked episode.\n"
    )

    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("cohort_table1.csv", _table1_csv(raw))
        archive.writestr("outcome_distribution.csv", _outcomes_csv(raw))
        archive.writestr("aligned_risk_score_registry.csv", _risk_registry_csv())
        archive.writestr("shap_findings.txt", shap_text)
        archive.writestr("methods_and_limitations.txt", limitations)
        archive.writestr("manifest.json", json.dumps(manifest, indent=2))
    output.seek(0)
    return output
