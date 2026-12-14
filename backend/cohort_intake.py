from __future__ import annotations

import io
import math
import threading
import uuid
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd


TEMPLATE_COLUMNS = (
    "patient_reference",
    "active_ln_year",
    "ln_class",
    "age_at_induction",
    "remission_12_months",
    "ckd_24_months",
    "relapse_24_months",
    "proteinuria_baseline",
    "proteinuria_3_months",
    "proteinuria_6_months",
    "proteinuria_12_months",
    "proteinuria_18_months",
    "proteinuria_24_months",
    "creatinine_baseline",
    "creatinine_24_months",
)
REQUIRED_COLUMNS = ("patient_reference", "active_ln_year", "ln_class")
MAX_IMPORT_ROWS = 500
MAX_IMPORT_BYTES = 2 * 1024 * 1024

_LOCK = threading.RLock()
_ADDED_EPISODES: list[dict[str, Any]] = []
_PREVIEWS: dict[str, list[dict[str, Any]]] = {}
_NEXT_EPISODE_NUMBER = 1


class IntakeValidationError(ValueError):
    def __init__(self, errors: list[dict[str, Any]]):
        self.errors = errors
        super().__init__(errors[0]["message"] if errors else "Patient intake validation failed")


def _is_blank(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    try:
        return bool(pd.isna(value))
    except (TypeError, ValueError):
        return False


def _error(row: int, field: str, message: str) -> dict[str, Any]:
    return {"row": row, "field": field, "message": message}


def _number(
    value: Any,
    *,
    row: int,
    field: str,
    errors: list[dict[str, Any]],
    integer: bool = False,
    minimum: float = 0,
    maximum: float | None = None,
    required: bool = False,
) -> int | float | None:
    if _is_blank(value):
        if required:
            errors.append(_error(row, field, "Required field"))
        return None
    if isinstance(value, bool):
        errors.append(_error(row, field, "Enter a valid number"))
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError, OverflowError):
        errors.append(_error(row, field, "Enter a valid number"))
        return None
    if not math.isfinite(parsed):
        errors.append(_error(row, field, "Enter a finite number"))
        return None
    if integer and not parsed.is_integer():
        errors.append(_error(row, field, "Enter a whole number"))
        return None
    if parsed < minimum or (maximum is not None and parsed > maximum):
        range_text = f"between {int(minimum)} and {int(maximum)}" if maximum is not None else f"at least {minimum}"
        errors.append(_error(row, field, f"Value must be {range_text}"))
        return None
    return int(parsed) if integer else parsed


def _ln_class(value: Any, *, row: int, errors: list[dict[str, Any]]) -> str | None:
    if _is_blank(value):
        errors.append(_error(row, "ln_class", "Required field"))
        return None
    key = str(value).upper().replace("CLASS", "").replace(" ", "").replace("/", "+")
    labels = {
        "3": "Class III",
        "III": "Class III",
        "4": "Class IV",
        "IV": "Class IV",
        "35": "Class III + V",
        "3+5": "Class III + V",
        "III+V": "Class III + V",
        "45": "Class IV + V",
        "4+5": "Class IV + V",
        "IV+V": "Class IV + V",
    }
    label = labels.get(key)
    if label is None:
        errors.append(_error(row, "ln_class", "Use III, IV, III + V, or IV + V"))
    return label


def _outcome(value: Any, *, row: int, field: str, errors: list[dict[str, Any]]) -> bool | None:
    if _is_blank(value):
        return None
    if isinstance(value, bool):
        return value
    key = str(value).strip().casefold()
    if key in {"yes", "y", "true", "1", "1.0"}:
        return True
    if key in {"no", "n", "false", "0", "0.0"}:
        return False
    if key in {"unknown", "unavailable", "na", "n/a"}:
        return None
    errors.append(_error(row, field, "Use Yes, No, or Unknown"))
    return None


def _normalize_episode(payload: dict[str, Any], *, row: int) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    errors: list[dict[str, Any]] = []
    patient_value = payload.get("patient_reference")
    patient_reference = ""
    if _is_blank(patient_value):
        errors.append(_error(row, "patient_reference", "Required field"))
    elif isinstance(patient_value, bool) or not isinstance(patient_value, (str, int, float)):
        errors.append(_error(row, "patient_reference", "Enter a text or numeric patient reference"))
    else:
        patient_reference = str(patient_value).strip()
        if len(patient_reference) > 64:
            errors.append(_error(row, "patient_reference", "Use 64 characters or fewer"))

    current_year = datetime.now(timezone.utc).year
    active_year = _number(
        payload.get("active_ln_year"),
        row=row,
        field="active_ln_year",
        errors=errors,
        integer=True,
        minimum=1900,
        maximum=current_year + 1,
        required=True,
    )
    age = _number(
        payload.get("age_at_induction"),
        row=row,
        field="age_at_induction",
        errors=errors,
        integer=True,
        minimum=0,
        maximum=100,
    )
    ln_class = _ln_class(payload.get("ln_class"), row=row, errors=errors)

    outcomes = {
        "remission12": _outcome(payload.get("remission_12_months"), row=row, field="remission_12_months", errors=errors),
        "ckd24": _outcome(payload.get("ckd_24_months"), row=row, field="ckd_24_months", errors=errors),
        "relapse24": _outcome(payload.get("relapse_24_months"), row=row, field="relapse_24_months", errors=errors),
    }
    proteinuria = [
        {
            "month": month,
            "value": _number(payload.get(field), row=row, field=field, errors=errors),
        }
        for month, field in [
            (0, "proteinuria_baseline"),
            (3, "proteinuria_3_months"),
            (6, "proteinuria_6_months"),
            (12, "proteinuria_12_months"),
            (18, "proteinuria_18_months"),
            (24, "proteinuria_24_months"),
        ]
    ]
    creatinine = [
        {
            "month": month,
            "value": _number(payload.get(field), row=row, field=field, errors=errors),
        }
        for month, field in [(0, "creatinine_baseline"), (24, "creatinine_24_months")]
    ]
    if errors:
        return None, errors
    return {
        "patientId": patient_reference,
        "lnClass": ln_class,
        "ageAtInduction": age,
        "yearActiveLn": active_year,
        "outcomes": outcomes,
        "proteinuria": proteinuria,
        "creatinine": creatinine,
    }, []


def _episode_key(episode: dict[str, Any]) -> tuple[str, int, str]:
    return (
        str(episode["patientId"]).strip().casefold(),
        int(episode["yearActiveLn"]),
        str(episode["lnClass"]),
    )


def _duplicate_error(row: int) -> dict[str, Any]:
    return _error(row, "episode", "This patient reference, active-LN year, and LN class already exist")


def _current_keys(source_keys: set[tuple[str, int, str]]) -> set[tuple[str, int, str]]:
    return set(source_keys) | {_episode_key(episode) for episode in _ADDED_EPISODES}


def _materialize(normalized: dict[str, Any], *, source: str) -> dict[str, Any]:
    global _NEXT_EPISODE_NUMBER
    episode_id = f"LN-ADDED-{_NEXT_EPISODE_NUMBER:04d}"
    _NEXT_EPISODE_NUMBER += 1
    patient_id = str(normalized["patientId"])
    return {
        "episodeId": episode_id,
        "patientId": patient_id,
        "displayId": f"Added episode / Patient {patient_id}",
        "lnClass": normalized["lnClass"],
        "ageAtInduction": normalized["ageAtInduction"],
        "yearActiveLn": normalized["yearActiveLn"],
        "outcomes": deepcopy(normalized["outcomes"]),
        "proteinuria": deepcopy(normalized["proteinuria"]),
        "creatinine": deepcopy(normalized["creatinine"]),
        "entrySource": source,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "assessmentStatus": "not_assessed",
    }


def add_single_episode(payload: dict[str, Any], *, source_keys: set[tuple[str, int, str]]) -> dict[str, Any]:
    normalized, errors = _normalize_episode(payload, row=1)
    if errors or normalized is None:
        raise IntakeValidationError(errors)
    with _LOCK:
        if _episode_key(normalized) in _current_keys(source_keys):
            raise IntakeValidationError([_duplicate_error(1)])
        episode = _materialize(normalized, source="manual")
        _ADDED_EPISODES.append(episode)
        return deepcopy(episode)


def _read_import(filename: str, content: bytes) -> pd.DataFrame:
    if not content:
        raise IntakeValidationError([_error(1, "file", "Choose a non-empty CSV or XLSX file")])
    if len(content) > MAX_IMPORT_BYTES:
        raise IntakeValidationError([_error(1, "file", "File must be 2 MB or smaller")])
    suffix = Path(filename).suffix.casefold()
    try:
        if suffix == ".csv":
            frame = pd.read_csv(io.BytesIO(content), dtype=object, nrows=MAX_IMPORT_ROWS + 1)
        elif suffix == ".xlsx":
            frame = pd.read_excel(io.BytesIO(content), dtype=object, nrows=MAX_IMPORT_ROWS + 1)
        else:
            raise IntakeValidationError([_error(1, "file", "Use a CSV or XLSX file")])
    except IntakeValidationError:
        raise
    except Exception as exc:  # noqa: BLE001 - parser details are not useful to the user
        raise IntakeValidationError([_error(1, "file", "The spreadsheet could not be read")]) from exc
    frame.columns = [str(column).strip().casefold() for column in frame.columns]
    missing = [column for column in REQUIRED_COLUMNS if column not in frame.columns]
    if missing:
        raise IntakeValidationError(
            [_error(1, column, f"Missing required column: {column}") for column in missing]
        )
    if frame.empty:
        raise IntakeValidationError([_error(1, "file", "The spreadsheet contains no patient rows")])
    if len(frame) > MAX_IMPORT_ROWS:
        raise IntakeValidationError([_error(1, "file", "Import up to 500 rows at a time")])
    return frame


def preview_import(
    filename: str,
    content: bytes,
    *,
    source_keys: set[tuple[str, int, str]],
) -> dict[str, Any]:
    frame = _read_import(filename, content)
    normalized_rows: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    duplicate_rows = 0
    with _LOCK:
        seen = _current_keys(source_keys)
    for position, payload in enumerate(frame.to_dict(orient="records"), start=2):
        normalized, row_errors = _normalize_episode(payload, row=position)
        if row_errors or normalized is None:
            errors.extend(row_errors)
            continue
        key = _episode_key(normalized)
        if key in seen:
            errors.append(_duplicate_error(position))
            duplicate_rows += 1
            continue
        seen.add(key)
        normalized_rows.append(normalized)

    result: dict[str, Any] = {
        "valid": not errors,
        "filename": Path(filename).name,
        "totalRows": int(len(frame)),
        "validRows": len(normalized_rows),
        "duplicateRows": duplicate_rows,
        "errors": errors,
    }
    if not errors:
        token = uuid.uuid4().hex
        with _LOCK:
            _PREVIEWS[token] = deepcopy(normalized_rows)
        result["previewToken"] = token
    return result


def commit_import(preview_token: object, *, source_keys: set[tuple[str, int, str]]) -> list[dict[str, Any]]:
    if not isinstance(preview_token, str) or not preview_token.strip():
        raise IntakeValidationError([_error(1, "previewToken", "Provide a preview token before importing")])
    with _LOCK:
        normalized_rows = _PREVIEWS.get(preview_token)
        if normalized_rows is None:
            raise IntakeValidationError([_error(1, "previewToken", "Preview this file again before importing")])
        seen = _current_keys(source_keys)
        duplicate_errors: list[dict[str, Any]] = []
        for row_number, normalized in enumerate(normalized_rows, start=2):
            key = _episode_key(normalized)
            if key in seen:
                duplicate_errors.append(_duplicate_error(row_number))
            seen.add(key)
        if duplicate_errors:
            raise IntakeValidationError(duplicate_errors)
        added = [_materialize(normalized, source="spreadsheet_import") for normalized in normalized_rows]
        _ADDED_EPISODES.extend(added)
        _PREVIEWS.pop(preview_token)
        return deepcopy(added)


def list_added_episodes() -> list[dict[str, Any]]:
    with _LOCK:
        return deepcopy(_ADDED_EPISODES)


def template_csv() -> str:
    return ",".join(TEMPLATE_COLUMNS) + "\r\n"


def reset_intake_state() -> None:
    global _NEXT_EPISODE_NUMBER
    with _LOCK:
        _ADDED_EPISODES.clear()
        _PREVIEWS.clear()
        _NEXT_EPISODE_NUMBER = 1
    try:
        from .services import get_dashboard_payload

        get_dashboard_payload.cache_clear()
    except ImportError:
        pass
