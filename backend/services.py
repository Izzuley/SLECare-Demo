from __future__ import annotations

import json
import hashlib
import math
import pickle
import threading
from collections import OrderedDict
from copy import deepcopy
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from catboost import Pool

from .cohort_intake import list_added_episodes
from .data_registry import DATA_LINKAGE_VERSION, EpisodeLink, build_episode_registry, linkage_audit

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
COHORT_WORKBOOK = DATA_DIR / "synthetic_ln_cohort.xlsx"
MODEL_DIR = ROOT / "model"
ASSET_DIR = ROOT / "assets"

MODULES = [
    "Cohort Overview",
    "Patient Risk Assessment",
    "High-Risk Patients",
    "Patient Timeline",
    "Global Risk Drivers",
    "Research Export",
    "Patient Twins",
]

CKD_TARGET = "CKD"
REMISSION_TARGET = "CR_12_MTH_PRED_10"
THRESHOLD_VERSION = "prototype-score-bands-v1"
LOW_SCORE_CUTOFF = 0.30
HIGH_SCORE_CUTOFF = 0.70
THRESHOLD_METADATA = {
    "version": THRESHOLD_VERSION,
    "kind": "prototype_model_score_band",
    "lowUpperExclusive": LOW_SCORE_CUTOFF,
    "highLowerInclusive": HIGH_SCORE_CUTOFF,
    "nativeClassBoundary": 0.50,
    "label": "Model score band",
    "rationale": "Symmetric uncertainty band around the CatBoost 0.50 class boundary.",
}

FEATURE_LABELS = {
    "CREAT BASELINE": "Baseline creatinine",
    "ALBUMIN BASELINE": "Baseline albumin",
    "C4 PRETX": "Pretreatment C4",
    "C3 PRE TX": "Pretreatment C3",
    "CHRONIC INDEX": "Chronicity index",
    "ACTIVE INDEX": "Activity index",
    "GLOBAL SCLEROSIS": "Global sclerosis",
    "MONTH INTERVAL TO INDUCTION TX": "Interval to induction treatment",
    "UPCI PRE TX": "Pretreatment UPCI",
    "LA": "Lupus anticoagulant",
    "ACE/ARB": "ACE/ARB exposure marker",
    "CKD": "Baseline CKD marker",
    "AC KIDNEY INJURY INITIAL (AKI)": "Initial acute kidney injury",
    "RACE": "Race code",
    "GENDER": "Gender code",
}

CLINICAL_MEANINGS = {
    "CREAT BASELINE": "higher baseline creatinine may reflect greater renal impairment in the model",
    "ALBUMIN BASELINE": "albumin level contributes to the model's estimate of clinical status",
    "C4 PRETX": "pretreatment complement C4 contributes to immune activity context in the model",
    "CHRONIC INDEX": "higher chronicity index reflects more chronic biopsy change in the model",
    "ACTIVE INDEX": "activity index contributes biopsy activity context in the model",
    "GLOBAL SCLEROSIS": "global sclerosis contributes biopsy chronic damage context in the model",
    "MONTH INTERVAL TO INDUCTION TX": "longer interval to induction treatment contributes timing context in the model",
    "UPCI PRE TX": "pretreatment proteinuria contributes kidney involvement context in the model",
    "LA": "positive lupus anticoagulant is associated with higher predicted risk in the model",
    "ACE/ARB": "ACE/ARB marker is included as a treatment-context variable in the model",
    "CKD": "CKD status contributes to delayed-remission risk in the model",
    "RACE": "race code is associated with different predicted risk patterns in the model",
}

PREDICTION_CACHE_MAX_SIZE = 256
_PREDICTION_CACHE: OrderedDict[str, dict[str, Any]] = OrderedDict()
# Flask's dev server is threaded; guard the LRU ordering mutations so concurrent
# requests cannot corrupt the OrderedDict (move_to_end / popitem races).
_PREDICTION_CACHE_LOCK = threading.Lock()

# Continuous variables available for neutral model sensitivity analysis.
MODIFIABLE_FEATURES: list[dict[str, Any]] = [
    {"feature": "CREAT BASELINE", "lowerIsBetter": True},
    {"feature": "ALBUMIN BASELINE", "lowerIsBetter": False},
    {"feature": "UPCI PRE TX", "lowerIsBetter": True},
    {"feature": "C4 PRETX", "lowerIsBetter": False},
    {"feature": "CHRONIC INDEX", "lowerIsBetter": True},
    {"feature": "ACTIVE INDEX", "lowerIsBetter": True},
    {"feature": "GLOBAL SCLEROSIS", "lowerIsBetter": True},
    {"feature": "MONTH INTERVAL TO INDUCTION TX", "lowerIsBetter": True},
]


def _clean_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating, float)):
        if math.isnan(float(value)):
            return None
        return float(value)
    if isinstance(value, (datetime, pd.Timestamp)):
        return value.isoformat()
    if pd.isna(value):
        return None
    return value


@lru_cache(maxsize=8)
def _artifact_sha256(relative_path: str) -> str:
    digest = hashlib.sha256()
    with (ROOT / relative_path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _is_model_numeric(value: Any) -> bool:
    """True if a provided input value can be used as a model float.

    Empty/None values are not "invalid" - they are simply missing and get
    imputed with cohort medians. Anything else that cannot be parsed as a
    finite float (e.g. a stray text entry) is flagged as invalid input.
    """
    if value is None or value == "":
        return True
    try:
        return not math.isnan(float(value))
    except (TypeError, ValueError):
        return False


def _to_model_float(value: Any, fallback: float) -> float:
    """Coerce a raw input to a model-ready float, falling back when unusable.

    Guards every model entry point: missing, empty, non-numeric, or NaN values
    all resolve to the supplied cohort-median fallback instead of raising.
    """
    if value is None or value == "":
        return fallback
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return fallback
    if math.isnan(parsed):
        return fallback
    return parsed


def _risk_category(probability: float) -> str:
    if probability >= HIGH_SCORE_CUTOFF:
        return "High"
    if probability >= LOW_SCORE_CUTOFF:
        return "Moderate"
    return "Low"


def _review_priority(outcomes: list[dict[str, Any]]) -> dict[str, Any]:
    """Derive an operational queue signal without merging outcome classifications."""
    if len(outcomes) != 2:
        raise ValueError("Review priority requires separate CKD and delayed-remission outcomes")
    trigger = max(outcomes, key=lambda outcome: float(outcome["probability"]))
    score = float(trigger["probability"])
    mean_score = sum(float(outcome["probability"]) for outcome in outcomes) / len(outcomes)
    main_reason = ", ".join(driver["displayName"] for driver in trigger.get("topRiskDrivers", [])[:2])
    return {
        "band": _risk_category(score),
        "score": round(score, 4),
        "meanScore": round(mean_score, 4),
        "triggerOutcome": trigger["target"],
        "mainReason": main_reason or "Local SHAP drivers available in assessment view",
        "basis": "Operational review priority from the worse outcome score band",
        "disclaimer": "Queue-ordering signal only—not a third clinical prediction or combined patient-risk classification.",
    }


@lru_cache(maxsize=1)
def _raw_df() -> pd.DataFrame:
    return pd.read_excel(COHORT_WORKBOOK, sheet_name="Sheet1")


@lru_cache(maxsize=1)
def synthetic_evaluation() -> dict[str, Any]:
    return json.loads((MODEL_DIR / "synthetic_evaluation.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _ckd_features() -> list[str]:
    return json.loads((MODEL_DIR / "ckd_rfe_features.json").read_text())


@lru_cache(maxsize=1)
def _remission_features() -> list[str]:
    return json.loads((MODEL_DIR / "remission_rfe_features.json").read_text())


@lru_cache(maxsize=1)
def _ckd_df() -> pd.DataFrame:
    return pd.read_csv(DATA_DIR / "CB_CKD_cleaned_with_target.csv")


@lru_cache(maxsize=1)
def _remission_df() -> pd.DataFrame:
    return pd.read_csv(DATA_DIR / "CB_Remission_cleaned_with_target.csv")


@lru_cache(maxsize=1)
def _episode_registry() -> tuple[EpisodeLink, ...]:
    return build_episode_registry(_raw_df(), _ckd_df(), _remission_df())


@lru_cache(maxsize=1)
def _dual_links() -> tuple[EpisodeLink, ...]:
    return tuple(
        link
        for link in _episode_registry()
        if link.ckd_index is not None and link.remission_index is not None
    )


@lru_cache(maxsize=1)
def _ckd_model() -> Any:
    with (MODEL_DIR / "catboost_ckd_model.pkl").open("rb") as handle:
        return pickle.load(handle)


@lru_cache(maxsize=1)
def _remission_model() -> Any:
    with (MODEL_DIR / "catboost_remission_model.pkl").open("rb") as handle:
        return pickle.load(handle)


def _feature_frame(values: dict[str, Any], features: list[str], source: pd.DataFrame) -> pd.DataFrame:
    model_key = "ckd" if CKD_TARGET in source.columns and REMISSION_TARGET not in source.columns else "remission"
    model_spec = next(model for model in synthetic_evaluation()["models"] if model["key"] == model_key)
    medians = model_spec["trainMedians"]
    row = {feature: _to_model_float(values.get(feature), medians.get(feature, 0.0)) for feature in features}
    return pd.DataFrame([row], columns=features)


def _apply_categorical_casts(model: Any, frame: pd.DataFrame, features: list[str]) -> pd.DataFrame:
    for index in model.get_cat_feature_indices():
        feature = features[index]
        frame[feature] = frame[feature].round().astype(int)
    return frame


def _prepared_frame(
    model_name: str, features: list[str], source: pd.DataFrame, values: dict[str, Any]
) -> tuple[Any, pd.DataFrame]:
    frame = _feature_frame(values, features, source)
    model = _ckd_model() if model_name == "ckd" else _remission_model()
    return model, _apply_categorical_casts(model, frame, features)


def _prediction_cache_key(inputs: dict[str, Any], patient_ref: str | None, selected_target: str | None = None) -> str:
    key_payload: dict[str, Any] = {"patientRef": patient_ref or "Manual input", "target": selected_target or "both"}
    if selected_target in (None, "ckd"):
        ckd_features = _ckd_features()
        _, ckd_frame = _prepared_frame("ckd", ckd_features, _ckd_df(), inputs)
        key_payload["ckd"] = [_clean_value(ckd_frame.iloc[0][feature]) for feature in ckd_features]
    if selected_target in (None, "remission"):
        remission_features = _remission_features()
        _, remission_frame = _prepared_frame("remission", remission_features, _remission_df(), inputs)
        key_payload["remission"] = [_clean_value(remission_frame.iloc[0][feature]) for feature in remission_features]
    return json.dumps(key_payload, sort_keys=True, separators=(",", ":"))


def _prediction_cache_get(cache_key: str) -> dict[str, Any] | None:
    with _PREDICTION_CACHE_LOCK:
        cached = _PREDICTION_CACHE.get(cache_key)
        if cached is None:
            return None
        _PREDICTION_CACHE.move_to_end(cache_key)
        return deepcopy(cached)


def _prediction_cache_set(cache_key: str, payload: dict[str, Any]) -> None:
    with _PREDICTION_CACHE_LOCK:
        _PREDICTION_CACHE[cache_key] = deepcopy(payload)
        _PREDICTION_CACHE.move_to_end(cache_key)
        while len(_PREDICTION_CACHE) > PREDICTION_CACHE_MAX_SIZE:
            _PREDICTION_CACHE.popitem(last=False)


def _clear_prediction_cache() -> None:
    with _PREDICTION_CACHE_LOCK:
        _PREDICTION_CACHE.clear()


def _driver_payload(feature: str, value: Any, shap_value: float, rank: int) -> dict[str, Any]:
    return {
        "feature": feature,
        "displayName": FEATURE_LABELS.get(feature, feature.title()),
        "value": _clean_value(value),
        "shapValue": round(float(shap_value), 4),
        "direction": "increases risk" if shap_value >= 0 else "reduces risk",
        "rank": rank,
        "clinicalMeaning": CLINICAL_MEANINGS.get(
            feature, "this feature contributes to the model association for this prediction"
        ),
        "evidenceScope": "model association, not causation",
    }


def _drivers_from_shap_row(
    frame_row: pd.Series, features: list[str], shap_row: np.ndarray
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    ordered = sorted(zip(features, frame_row.tolist(), shap_row), key=lambda item: abs(item[2]), reverse=True)
    risk_items = [item for item in ordered if item[2] > 0][:5]
    protective_items = [item for item in ordered if item[2] < 0][:3]
    risk = [
        _driver_payload(feature, value, shap_value, rank)
        for rank, (feature, value, shap_value) in enumerate(risk_items, start=1)
    ]
    protective = [
        _driver_payload(feature, value, shap_value, rank)
        for rank, (feature, value, shap_value) in enumerate(protective_items, start=1)
    ]
    return risk, protective


def _local_shap(model_name: str, frame: pd.DataFrame, features: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    model = _ckd_model() if model_name == "ckd" else _remission_model()
    pool = Pool(frame, cat_features=model.get_cat_feature_indices())
    # CatBoost returns one contribution per feature plus the expected value.
    values = model.get_feature_importance(pool, type="ShapValues", thread_count=2)[0, :-1]
    return _drivers_from_shap_row(frame.iloc[0], features, np.asarray(values))


def _predict_one(
    target: str,
    model_name: str,
    model_file: str,
    features: list[str],
    source: pd.DataFrame,
    values: dict[str, Any],
) -> dict[str, Any]:
    model, frame = _prepared_frame(model_name, features, source, values)
    probability = float(model.predict_proba(frame)[0][1])
    top_risk, protective = _local_shap(model_name, frame, features)
    category = _risk_category(probability)
    return {
        "target": target,
        "targetEvent": "CKD model score" if target == "CKD" else "Delayed-remission model score",
        "modelFile": model_file,
        "modelHash": _artifact_sha256(model_file),
        "probability": round(probability, 4),
        "riskCategory": category,
        "thresholdNotes": THRESHOLD_METADATA["label"],
        "thresholdVersion": THRESHOLD_VERSION,
        "scoreKind": "uncalibrated_catboost_model_score",
        "topRiskDrivers": top_risk,
        "protectiveFactors": protective,
    }


def _batch_predict_outcomes(
    target: str,
    model_name: str,
    model_file: str,
    features: list[str],
    source: pd.DataFrame,
    input_rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    frames = pd.concat([_feature_frame(values, features, source) for values in input_rows], ignore_index=True)
    model = _ckd_model() if model_name == "ckd" else _remission_model()
    frames = _apply_categorical_casts(model, frames, features)
    probabilities = model.predict_proba(frames)[:, 1]
    pool = Pool(frames, cat_features=model.get_cat_feature_indices())
    values = model.get_feature_importance(pool, type="ShapValues", thread_count=2)[:, :-1]
    outcomes = []
    for index, probability in enumerate(probabilities):
        risk, protective = _drivers_from_shap_row(frames.iloc[index], features, values[index])
        outcomes.append(
            {
                "target": target,
                "targetEvent": "CKD model score" if target == "CKD" else "Delayed-remission model score",
                "modelFile": model_file,
                "modelHash": _artifact_sha256(model_file),
                "probability": round(float(probability), 4),
                "riskCategory": _risk_category(float(probability)),
                "thresholdNotes": THRESHOLD_METADATA["label"],
                "thresholdVersion": THRESHOLD_VERSION,
                "scoreKind": "uncalibrated_catboost_model_score",
                "topRiskDrivers": risk,
                "protectiveFactors": protective,
            }
        )
    return outcomes


def _prediction_probability(model_name: str, features: list[str], source: pd.DataFrame, values: dict[str, Any]) -> float:
    model, frame = _prepared_frame(model_name, features, source, values)
    return float(model.predict_proba(frame)[0][1])


def _summary_drivers(values: dict[str, Any], preferred_features: list[str]) -> list[dict[str, Any]]:
    drivers = []
    for feature in preferred_features:
        value = values.get(feature)
        if value not in (None, "", 0, 0.0):
            drivers.append(
                {
                    "feature": feature,
                    "displayName": FEATURE_LABELS.get(feature, feature.title()),
                    "value": _clean_value(value),
                    "shapValue": 0,
                    "direction": "increases risk",
                    "rank": len(drivers) + 1,
                    "clinicalMeaning": CLINICAL_MEANINGS.get(
                        feature, "this feature contributes to model association for prototype prioritization"
                    ),
                    "evidenceScope": "prototype driver summary; local SHAP is generated in Patient Risk Assessment",
                }
            )
        if len(drivers) == 4:
            break
    return drivers


def _fast_prediction_summary(inputs: dict[str, Any], patient_ref: str) -> dict[str, Any]:
    ckd_probability = _prediction_probability("ckd", _ckd_features(), _ckd_df(), inputs)
    remission_probability = _prediction_probability("remission", _remission_features(), _remission_df(), inputs)
    result = {
        "schemaVersion": "2.1",
        "patientRef": patient_ref,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "predictionKind": "summary",
        "predictionSource": "catboost",
        "shapSource": "mock_shap",
        "inputValidation": {"missingRequiredFields": [], "warnings": []},
        "outcomes": [
            {
                "target": "CKD",
                "targetEvent": "CKD model score",
                "modelFile": "model/catboost_ckd_model.pkl",
                "probability": round(ckd_probability, 4),
                "riskCategory": _risk_category(ckd_probability),
                "thresholdNotes": THRESHOLD_METADATA["label"],
                "thresholdVersion": THRESHOLD_VERSION,
                "scoreKind": "uncalibrated_catboost_model_score",
                "topRiskDrivers": _summary_drivers(
                    inputs, ["CREAT BASELINE", "LA", "CHRONIC INDEX", "C4 PRETX", "RACE", "ALBUMIN BASELINE"]
                ),
                "protectiveFactors": [],
            },
            {
                "target": "Delayed remission",
                "targetEvent": "Delayed-remission model score",
                "modelFile": "model/catboost_remission_model.pkl",
                "probability": round(remission_probability, 4),
                "riskCategory": _risk_category(remission_probability),
                "thresholdNotes": THRESHOLD_METADATA["label"],
                "thresholdVersion": THRESHOLD_VERSION,
                "scoreKind": "uncalibrated_catboost_model_score",
                "topRiskDrivers": _summary_drivers(
                    inputs,
                    ["CKD", "MONTH INTERVAL TO INDUCTION TX", "GLOBAL SCLEROSIS", "RACE", "ACE/ARB", "LA"],
                ),
                "protectiveFactors": [],
            },
        ],
    }
    result["reviewPriority"] = _review_priority(result["outcomes"])
    result["llmExplanation"] = explain_payload(result)
    return result


def explain_payload(result: dict[str, Any]) -> dict[str, Any]:
    statements = []
    drivers = []
    protective = []
    for outcome in result["outcomes"]:
        top = outcome["topRiskDrivers"][:3]
        top_names = ", ".join(driver["displayName"] for driver in top) or "available model features"
        statements.append(
            f"The CatBoost {outcome['target']} score is in the {outcome['riskCategory'].lower()} "
            f"band ({outcome['probability']:.2f}), with main contributors including {top_names}."
        )
        drivers.extend([driver["displayName"] for driver in top])
        protective.extend([driver["displayName"] for driver in outcome["protectiveFactors"][:2]])
    return {
        "summary": " ".join(statements),
        "mainDrivers": list(dict.fromkeys(drivers))[:6],
        "protectiveFactors": list(dict.fromkeys(protective))[:4],
        "safetyNote": "Decision-support output; interpret alongside the complete clinical record.",
    }


def _input_validation(inputs: dict[str, Any], selected_target: str | None = None) -> dict[str, Any]:
    """Report missing and non-numeric fields for a prediction request.

    Both missing and invalid (non-numeric) entries are imputed with cohort
    medians downstream; this surfaces that to the clinician instead of failing.
    """
    inputs = inputs or {}
    all_features = sorted(set(
        (_ckd_features() if selected_target in (None, "ckd") else [])
        + (_remission_features() if selected_target in (None, "remission") else [])
    ))
    missing = [feature for feature in all_features if inputs.get(feature) in (None, "")]
    invalid = [
        feature
        for feature in all_features
        if inputs.get(feature) not in (None, "") and not _is_model_numeric(inputs.get(feature))
    ]
    warnings: list[str] = []
    if invalid:
        warnings.append(
            "Non-numeric entries ("
            + ", ".join(FEATURE_LABELS.get(feature, feature) for feature in invalid)
            + ") were ignored and imputed with model-ready cohort medians."
        )
    if missing:
        warnings.append(
            "Missing fields were imputed with model-ready cohort medians for prototype prediction."
        )
    return {"missingRequiredFields": missing, "invalidFields": invalid, "warnings": warnings}


def predict_patient(
    inputs: dict[str, Any], patient_ref: str | None = None, selected_target: str | None = None
) -> dict[str, Any]:
    if selected_target not in (None, "ckd", "remission"):
        raise ValueError("Prediction target must be ckd or remission")
    cache_key = _prediction_cache_key(inputs, patient_ref, selected_target)
    # Validation is recomputed per request and overrides any cached copy so a
    # cache hit never replays a stale warning set for differently-validated inputs.
    validation = _input_validation(inputs, selected_target)
    if validation["invalidFields"] or validation["missingRequiredFields"]:
        problems = []
        if validation["missingRequiredFields"]:
            problems.append("missing: " + ", ".join(validation["missingRequiredFields"]))
        if validation["invalidFields"]:
            problems.append("invalid: " + ", ".join(validation["invalidFields"]))
        raise ValueError("Prediction requires complete model-ready inputs (" + "; ".join(problems) + ")")
    cached_result = _prediction_cache_get(cache_key)
    if cached_result is not None:
        cached_result["inputValidation"] = validation
        return cached_result

    outcomes = []
    if selected_target in (None, "ckd"):
        outcomes.append(_predict_one("CKD", "ckd", "model/catboost_ckd_model.pkl", _ckd_features(), _ckd_df(), inputs))
    if selected_target in (None, "remission"):
        outcomes.append(_predict_one("Delayed remission", "remission", "model/catboost_remission_model.pkl", _remission_features(), _remission_df(), inputs))
    result = {
        "schemaVersion": "2.1",
        "patientRef": patient_ref or "Manual input",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "predictionKind": "full",
        "predictionSource": "catboost",
        "shapSource": "local_shap",
        "thresholdMetadata": THRESHOLD_METADATA,
        "dataLinkageVersion": DATA_LINKAGE_VERSION,
        "inputValidation": validation,
        "outcomes": outcomes,
    }
    result["reviewPriority"] = _review_priority(outcomes) if selected_target is None else None
    result["llmExplanation"] = explain_payload(result)
    _prediction_cache_set(cache_key, result)
    return deepcopy(result)


def _numeric_series_for_feature(feature: str) -> pd.Series | None:
    for source in (_ckd_df(), _remission_df(), _raw_df()):
        if feature in source.columns:
            values = pd.to_numeric(source[feature], errors="coerce").dropna()
            if not values.empty:
                return values
    return None


@lru_cache(maxsize=1)
def _modifiable_ranges() -> dict[str, dict[str, float]]:
    """Cohort percentile ranges for each modifiable feature.

    Perturbation targets are drawn from the patient cohort distribution so the
    simulated value stays in-distribution and clinically defensible.
    """
    ranges: dict[str, dict[str, float]] = {}
    for spec in MODIFIABLE_FEATURES:
        feature = spec["feature"]
        series = _numeric_series_for_feature(feature)
        if series is None:
            continue
        ranges[feature] = {
            "p25": float(series.quantile(0.25)),
            "p50": float(series.median()),
            "p75": float(series.quantile(0.75)),
            "min": float(series.min()),
            "max": float(series.max()),
        }
    return ranges


TWIN_DEFAULT_N = 12
TWIN_MIN_N = 3
TWIN_MAX_N = 30

# (month, raw column) pairs for a twin's real proteinuria trajectory.
TWIN_TRAJECTORY_COLS = [
    (0, "UPCI PRE TX"),
    (3, "UPCI 3 MTH"),
    (6, "UPCI 6 MTH"),
    (12, "UPCI 12 MTH"),
    (18, "UPCI 18 MTH"),
    (24, "UPCI 24MTH"),
]


def _twin_feature_order() -> list[str]:
    """Interpretable raw clinical features used for case-based similarity."""
    return [
        "AGE AT INDUCTION TX",
        "CREAT BASELINE",
        "ALBUMIN BASELINE",
        "C3 PRE TX",
        "C4 PRETX",
        "UPCI PRE TX",
        "CHRONIC INDEX",
        "ACTIVE INDEX",
        "GLOBAL SCLEROSIS",
        "MONTH INTERVAL TO INDUCTION TX",
        "AC KIDNEY INJURY INITIAL (AKI)",
    ]


def _twin_float(value: Any) -> float:
    if value is None or value == "":
        return float("nan")
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return float("nan")
    return parsed


@lru_cache(maxsize=1)
def _twin_matrix_imputed() -> tuple[np.ndarray, tuple[str, ...]]:
    features = _twin_feature_order()
    rows = _patient_rows()
    mat = np.array(
        [
            [_twin_float(_raw_df().iloc[row["rawIndex"]].get(feature)) for feature in features]
            for row in rows
        ],
        dtype=float,
    )
    col_median = np.nanmedian(mat, axis=0)
    col_median = np.where(np.isnan(col_median), 0.0, col_median)
    nan_mask = np.isnan(mat)
    mat[nan_mask] = np.take(col_median, np.where(nan_mask)[1])
    return mat, tuple(features)


@lru_cache(maxsize=1)
def _twin_median() -> np.ndarray:
    mat, _ = _twin_matrix_imputed()
    return np.median(mat, axis=0)


@lru_cache(maxsize=1)
def _twin_stats() -> tuple[np.ndarray, np.ndarray]:
    mat, _ = _twin_matrix_imputed()
    mean = mat.mean(axis=0)
    std = mat.std(axis=0)
    std = np.where(std == 0, 1.0, std)
    return mean, std


@lru_cache(maxsize=1)
def _twin_standardized() -> np.ndarray:
    mat, _ = _twin_matrix_imputed()
    mean, std = _twin_stats()
    return (mat - mean) / std


@lru_cache(maxsize=1)
def _twin_pca() -> tuple[Any, np.ndarray]:
    from sklearn.decomposition import PCA

    z = _twin_standardized()
    pca = PCA(n_components=2, random_state=0)
    coords = pca.fit_transform(z)
    return pca, coords


TWIN_SAFETY_NOTE = "Case-based comparison to support clinical review of similar recorded episodes."


def _twin_bool(value: Any, positive: float) -> bool | None:
    cleaned = _clean_value(value)
    if cleaned is None:
        return None
    try:
        return float(cleaned) == positive
    except (TypeError, ValueError):
        return None


def _twin_outcomes(index: int) -> dict[str, bool | None]:
    raw_index = _patient_rows()[index]["rawIndex"]
    raw_row = _raw_df().iloc[raw_index]
    return {
        "ckd": _twin_bool(raw_row.get("CKD 24 MONTH"), 1.0),
        "delayedRemission": _twin_bool(raw_row.get("CR 12 MTH PRED 10"), 0.0),
        "relapse": _twin_bool(raw_row.get("RELAPSE WITHIN 12 MONTH"), 1.0),
    }


def _twin_trajectory(index: int) -> list[dict[str, Any]]:
    raw_row = _raw_df().iloc[_patient_rows()[index]["rawIndex"]]
    points = []
    for month, column in TWIN_TRAJECTORY_COLS:
        if month == 0:
            creatinine = _clean_value(raw_row.get("CREAT BASELINE"))
        elif month == 24:
            creatinine = _clean_value(raw_row.get("CREAT 24 MONTH"))
        else:
            creatinine = None
        points.append(
            {"month": month, "upci": _clean_value(raw_row.get(column)), "creatinine": creatinine}
        )
    return points


def _twin_matched_on(
    z_query: np.ndarray, z_twin: np.ndarray, twin_inputs: dict[str, Any], query_inputs: dict[str, Any]
) -> list[dict[str, Any]]:
    features = _twin_feature_order()
    diffs = np.abs(z_query - z_twin)
    order = np.argsort(diffs)[:3]
    matched = []
    for j in order:
        feature = features[int(j)]
        matched.append(
            {
                "feature": feature,
                "displayName": FEATURE_LABELS.get(feature, feature.title()),
                "queryValue": _clean_value(query_inputs.get(feature)),
                "twinValue": _clean_value(twin_inputs.get(feature)),
            }
        )
    return matched


def _project_query(inputs: dict[str, Any]) -> tuple[np.ndarray, list[float]]:
    features = _twin_feature_order()
    mean, std = _twin_stats()
    median = _twin_median()
    raw = np.array([_twin_float(inputs.get(feature)) for feature in features], dtype=float)
    raw = np.where(np.isnan(raw), median, raw)
    z = (raw - mean) / std
    pca, _ = _twin_pca()
    xy = pca.transform(z.reshape(1, -1))[0]
    return z, [float(xy[0]), float(xy[1])]


def find_twins(
    patient_ref: str | None,
    inputs: dict[str, Any] | None,
    n: int = TWIN_DEFAULT_N,
) -> dict[str, Any]:
    try:
        n = int(n)
    except (TypeError, ValueError):
        n = TWIN_DEFAULT_N
    n = max(TWIN_MIN_N, min(TWIN_MAX_N, n))

    if not inputs:
        inputs = find_patient_clinical_inputs(patient_ref) or {}

    z_query, query_xy = _project_query(inputs)
    z_cohort = _twin_standardized()
    _, coords = _twin_pca()
    rows = _patient_rows()

    distances = np.linalg.norm(z_cohort - z_query, axis=1)
    d_max = float(distances.max()) or 1.0
    query_index = next((i for i, row in enumerate(rows) if row["id"] == patient_ref), None)
    order = [int(i) for i in np.argsort(distances) if query_index is None or int(i) != query_index]
    twin_indices = order[: min(n, len(rows))]

    cohort = [
        {
            "id": rows[i]["id"],
            "x": float(coords[i][0]),
            "y": float(coords[i][1]),
            "outcomes": _twin_outcomes(i),
        }
        for i in range(len(rows))
    ]

    twins = []
    for i in twin_indices:
        i = int(i)
        twins.append(
            {
                "id": rows[i]["id"],
                "displayId": rows[i]["displayId"],
                "x": float(coords[i][0]),
                "y": float(coords[i][1]),
                "similarity": round(100.0 * (1.0 - float(distances[i]) / d_max), 1),
                "outcomes": _twin_outcomes(i),
                "trajectory": _twin_trajectory(i),
                "matchedOn": _twin_matched_on(z_query, z_cohort[i], rows[i]["clinicalInputs"], inputs),
            }
        )

    breakdown = {}
    for lens in ("ckd", "delayedRemission", "relapse"):
        known = [t["outcomes"][lens] for t in twins if t["outcomes"][lens] is not None]
        positive = sum(1 for value in known if value)
        breakdown[lens] = {
            "positive": positive,
            "total": len(known),
            "pct": round(100.0 * positive / len(known), 1) if known else 0.0,
        }

    return {
        "schemaVersion": "1.0",
        "patientRef": patient_ref or "Manual input",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "n": n,
        "query": {"x": query_xy[0], "y": query_xy[1]},
        "cohort": cohort,
        "twins": twins,
        "outcomeBreakdown": breakdown,
        "safetyNote": TWIN_SAFETY_NOTE,
    }


def _confidence_label(reduction: float) -> str:
    # Deliberately cautious: cap at "Moderate" so outputs never read as
    # treatment certainty. Framed as a model-association strength, not advice.
    if reduction >= 0.10:
        return "Moderate"
    if reduction >= 0.03:
        return "Low-Moderate"
    return "Low"


def find_patient_inputs(patient_ref: str | None) -> dict[str, Any] | None:
    """Look up the model-ready inputs for a stored sample patient by reference."""
    if not patient_ref:
        return None
    for row in _patient_rows():
        if row["id"] == patient_ref:
            return deepcopy(row["inputs"])
    return None


def find_patient_clinical_inputs(patient_ref: str | None) -> dict[str, Any] | None:
    if not patient_ref:
        return None
    for row in _patient_rows():
        if row["id"] == patient_ref:
            return deepcopy(row["clinicalInputs"])
    return None


def _delta_payload(baseline: dict[str, Any], simulated: dict[str, Any]) -> dict[str, Any]:
    base_p = baseline["probability"]
    sim_p = simulated["probability"]
    delta = round(sim_p - base_p, 4)
    if delta < -0.005:
        direction = "reduced"
    elif delta > 0.005:
        direction = "increased"
    else:
        direction = "unchanged"
    return {
        "target": baseline["target"],
        "targetEvent": baseline["targetEvent"],
        "baselineProbability": base_p,
        "simulatedProbability": sim_p,
        "delta": delta,
        "deltaPercentagePoints": round(delta * 100, 1),
        "baselineCategory": baseline["riskCategory"],
        "simulatedCategory": simulated["riskCategory"],
        "direction": direction,
    }


SAFETY_NOTE = "Model-based sensitivity analysis showing how selected inputs influence each score."


def simulate_patient(
    patient_ref: str | None,
    modified_inputs: dict[str, Any],
    baseline_inputs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Clinical What-If Explorer: re-run prediction with modified variables.

    Returns the baseline prediction, the simulated prediction (each a full
    CatBoost + local SHAP RiskResult), and per-outcome deltas.
    """
    if baseline_inputs is None:
        baseline_inputs = find_patient_inputs(patient_ref)
    if baseline_inputs is None:
        baseline_inputs = {}

    sanitized: dict[str, Any] = {}
    for key, value in (modified_inputs or {}).items():
        if value in (None, ""):
            continue
        try:
            sanitized[key] = float(value)
        except (TypeError, ValueError):
            sanitized[key] = value

    simulated_inputs = {**baseline_inputs, **sanitized}

    baseline = predict_patient(baseline_inputs, patient_ref)
    sim_label = f"{patient_ref} (simulated)" if patient_ref else "Manual input (simulated)"
    simulated = predict_patient(simulated_inputs, sim_label)

    deltas = [
        _delta_payload(b, s)
        for b, s in zip(baseline["outcomes"], simulated["outcomes"])
    ]

    return {
        "schemaVersion": "1.0",
        "patientRef": patient_ref or "Manual input",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "modifiedInputs": {k: _clean_value(v) for k, v in sanitized.items()},
        "baseline": baseline,
        "simulated": simulated,
        "deltas": deltas,
        "safetyNote": SAFETY_NOTE,
    }


def _target_specs() -> list[dict[str, Any]]:
    return [
        {"target": "CKD", "model": "ckd", "features": _ckd_features(), "source": _ckd_df()},
        {
            "target": "Delayed remission",
            "model": "remission",
            "features": _remission_features(),
            "source": _remission_df(),
        },
    ]


def _removed_driver_simulation(
    patient_ref: str | None,
    baseline_inputs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Disabled legacy analysis retained only for source-history compatibility.

    Perturbs each candidate variable toward a cohort comparison value,
    quartile, re-runs the prediction, and ranks variables by the predicted risk
    reduction for each outcome. Reported as model associations, not advice.
    """
    raise RuntimeError("The driver-suggestion feature has been removed from the dashboard.")
    if baseline_inputs is None:
        baseline_inputs = find_patient_inputs(patient_ref)
    if baseline_inputs is None:
        baseline_inputs = {}

    ranges = _modifiable_ranges()
    specs = _target_specs()
    baseline_probs = {
        spec["target"]: round(
            _prediction_probability(spec["model"], spec["features"], spec["source"], baseline_inputs),
            4,
        )
        for spec in specs
    }

    rankings: dict[str, list[dict[str, Any]]] = {spec["target"]: [] for spec in specs}

    for mod in MODIFIABLE_FEATURES:
        feature = mod["feature"]
        lower_is_better = mod["lowerIsBetter"]
        if feature not in ranges:
            continue

        current = baseline_inputs.get(feature)
        try:
            current_value = float(current) if current not in (None, "") else None
        except (TypeError, ValueError):
            current_value = None
        if current_value is None:
            continue

        target_value = ranges[feature]["p25"] if lower_is_better else ranges[feature]["p75"]
        # Legacy comparison logic; this function is intentionally unreachable.
        # patient's current value; otherwise there is no improvement to claim.
        if lower_is_better and target_value >= current_value:
            continue
        if not lower_is_better and target_value <= current_value:
            continue

        perturbed_inputs = {**baseline_inputs, feature: target_value}

        for spec in specs:
            target = spec["target"]
            new_prob = round(
                _prediction_probability(spec["model"], spec["features"], spec["source"], perturbed_inputs),
                4,
            )
            reduction = round(baseline_probs[target] - new_prob, 4)
            if reduction <= 0:
                continue
            change = "decrease" if lower_is_better else "increase"
            rankings[target].append(
                {
                    "feature": feature,
                    "displayName": FEATURE_LABELS.get(feature, feature.title()),
                    "baselineValue": _clean_value(current_value),
                    "comparisonValue": round(target_value, 3),
                    "perturbation": f"Model {change} toward cohort {'25th' if lower_is_better else '75th'} percentile",
                    "baselineRisk": baseline_probs[target],
                    "simulatedRisk": new_prob,
                    "riskReduction": reduction,
                    "riskReductionPct": round(reduction * 100, 1),
                    "confidence": _confidence_label(reduction),
                    "clinicalMeaning": CLINICAL_MEANINGS.get(
                        feature, "this feature contributes to the model association for this prediction"
                    ),
                    "evidenceScope": "model association, not causation",
                }
            )

    top_driver: dict[str, Any] = {}
    for target, drivers in rankings.items():
        drivers.sort(key=lambda item: item["riskReduction"], reverse=True)
        for rank, driver in enumerate(drivers, start=1):
            driver["rank"] = rank
        top_driver[target] = drivers[0] if drivers else None

    return {
        "schemaVersion": "1.0",
        "patientRef": patient_ref or "Manual input",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "baselineRisk": baseline_probs,
        "rankings": rankings,
        "topDriver": top_driver,
        "safetyNote": SAFETY_NOTE,
    }


def _distribution(series: pd.Series) -> list[dict[str, Any]]:
    counts = series.dropna().value_counts().sort_index()
    return [{"name": str(_clean_value(index)), "value": int(value)} for index, value in counts.items()]


def _summary_stats(raw: pd.DataFrame) -> list[dict[str, Any]]:
    fields = [
        "CREAT BASELINE",
        "CREAT 24 MONTH",
        "ALBUMIN BASELINE",
        "C3 PRE TX",
        "C4 PRETX",
        "UPCI PRE TX",
        "CHRONIC INDEX",
        "ACTIVE INDEX",
    ]
    stats = []
    for field in fields:
        if field in raw.columns:
            values = pd.to_numeric(raw[field], errors="coerce").dropna()
            if not values.empty:
                stats.append(
                    {
                        "field": field,
                        "label": FEATURE_LABELS.get(field, field.title()),
                        "median": round(float(values.median()), 2),
                        "mean": round(float(values.mean()), 2),
                        "available": int(values.count()),
                    }
                )
    return stats


def _recorded_binary(value: Any, *, positive_value: float = 1.0) -> bool | None:
    """Return a recorded binary outcome without coercing non-binary labels."""
    cleaned = _clean_value(value)
    if cleaned is None:
        return None
    try:
        numeric = float(cleaned)
    except (TypeError, ValueError):
        return None
    if numeric not in (0.0, 1.0):
        return None
    return numeric == positive_value


def _cohort_number(value: Any) -> float | None:
    cleaned = _clean_value(value)
    if cleaned is None:
        return None
    try:
        numeric = float(cleaned)
    except (TypeError, ValueError):
        return None
    return numeric if math.isfinite(numeric) else None


def _cohort_integer(value: Any) -> int | None:
    numeric = _cohort_number(value)
    return int(numeric) if numeric is not None else None


def _cohort_patient_id(value: Any, raw_index: int) -> str:
    cleaned = _clean_value(value)
    if cleaned is None:
        return f"P{raw_index + 1:04d}"
    if isinstance(cleaned, float) and cleaned.is_integer():
        return str(int(cleaned))
    return str(cleaned)


def _ln_class_label(value: Any) -> str | None:
    numeric = _cohort_integer(value)
    labels = {
        3: "Class III",
        4: "Class IV",
        35: "Class III + V",
        45: "Class IV + V",
    }
    return labels.get(numeric)


def _cohort_episode_rows(raw: pd.DataFrame) -> list[dict[str, Any]]:
    """Return user-facing cohort observations from all raw workbook episodes."""
    proteinuria_columns = [
        (0, "UPCI PRE TX"),
        (3, "UPCI 3 MTH"),
        (6, "UPCI 6 MTH"),
        (12, "UPCI 12 MTH"),
        (18, "UPCI 18 MTH"),
        (24, "UPCI 24MTH"),
    ]
    rows: list[dict[str, Any]] = []
    for raw_index, row in raw.iterrows():
        index = int(raw_index)
        patient_id = _cohort_patient_id(row.get("PATIENT ID"), index)
        rows.append(
            {
                "episodeId": row["source_episode_id"],
                "patientId": patient_id,
                "displayId": f"Episode {index + 1} / Patient {patient_id}",
                "lnClass": _ln_class_label(row.get("WHO CLASS")),
                "ageAtInduction": _cohort_integer(row.get("AGE AT INDUCTION TX")),
                "yearActiveLn": _cohort_integer(row.get("YEAR ACTIVE LN")),
                "outcomes": {
                    "remission12": _recorded_binary(row.get("CR 12 MTH PRED 10")),
                    "ckd24": _recorded_binary(row.get("CKD 24 MONTH")),
                    "relapse24": _recorded_binary(row.get("RELAPSE WITHIN 24 MONTH")),
                },
                "proteinuria": [
                    {"month": month, "value": _cohort_number(row.get(column))}
                    for month, column in proteinuria_columns
                ],
                "creatinine": [
                    {"month": 0, "value": _cohort_number(row.get("CREAT BASELINE"))},
                    {"month": 24, "value": _cohort_number(row.get("CREAT 24 MONTH"))},
                ],
                "entrySource": "source_workbook",
                "createdAt": None,
                "assessmentStatus": "source_cohort",
            }
        )
    return rows


def cohort_source_keys() -> set[tuple[str, int, str]]:
    keys: set[tuple[str, int, str]] = set()
    for episode in _cohort_episode_rows(_raw_df()):
        if episode["yearActiveLn"] is None or episode["lnClass"] is None:
            continue
        keys.add(
            (
                str(episode["patientId"]).strip().casefold(),
                int(episode["yearActiveLn"]),
                str(episode["lnClass"]),
            )
        )
    return keys


def _timeline(row: pd.Series) -> list[dict[str, Any]]:
    creat = _clean_value(row.get("CREAT BASELINE"))
    creat24 = _clean_value(row.get("CREAT 24 MONTH"))
    points = [
        {"month": 0, "label": "Baseline", "creatinine": creat, "upci": _clean_value(row.get("UPCI PRE TX"))},
        {"month": 3, "label": "3M", "creatinine": None, "upci": _clean_value(row.get("UPCI 3 MTH"))},
        {"month": 6, "label": "6M", "creatinine": None, "upci": _clean_value(row.get("UPCI 6 MTH"))},
        {"month": 12, "label": "12M", "creatinine": None, "upci": _clean_value(row.get("UPCI 12 MTH"))},
        {"month": 18, "label": "18M", "creatinine": None, "upci": _clean_value(row.get("UPCI 18 MTH"))},
        {"month": 24, "label": "24M", "creatinine": creat24, "upci": _clean_value(row.get("UPCI 24MTH"))},
    ]
    return points


def _timeline_events(row: pd.Series) -> list[dict[str, Any]]:
    events = [
        {
            "kind": "biopsy",
            "label": "Kidney biopsy",
            "date": _clean_value(row.get("DATE OF BIOPSY")),
            "month": None,
            "status": "recorded" if _clean_value(row.get("DATE OF BIOPSY")) is not None else "unavailable",
        },
        {
            "kind": "induction",
            "label": "Induction treatment interval",
            "date": None,
            "month": _clean_value(row.get("MONTH INTERVAL TO INDUCTION TX")),
            "status": "recorded" if _clean_value(row.get("MONTH INTERVAL TO INDUCTION TX")) is not None else "unavailable",
        },
        {
            "kind": "remission",
            "label": "Complete remission by 12 months",
            "date": None,
            "month": 12,
            "status": _recorded_status(row.get("CR 12 MTH PRED 10")),
        },
        {
            "kind": "relapse",
            "label": "Relapse within 12 months",
            "date": None,
            "month": 12,
            "status": _recorded_status(row.get("RELAPSE WITHIN 12 MONTH")),
        },
    ]
    return events


def _recorded_status(value: Any) -> str:
    cleaned = _clean_value(value)
    if cleaned is None:
        return "unknown"
    try:
        return "yes" if float(cleaned) == 1.0 else "no"
    except (TypeError, ValueError):
        return "unknown"


def _model_inputs_for_link(link: EpisodeLink) -> dict[str, Any]:
    if link.ckd_index is None or link.remission_index is None:
        raise ValueError(f"{link.episode_id} does not have both model-ready rows")
    ckd_row = _ckd_df().iloc[link.ckd_index]
    remission_row = _remission_df().iloc[link.remission_index]
    inputs: dict[str, Any] = {}
    for feature in sorted(set(_ckd_features() + _remission_features())):
        if feature in _ckd_features():
            inputs[feature] = _clean_value(ckd_row.get(feature))
        else:
            inputs[feature] = _clean_value(remission_row.get(feature))
    return inputs


@lru_cache(maxsize=1)
def _patient_rows() -> list[dict[str, Any]]:
    raw = _raw_df()
    base_rows: list[dict[str, Any]] = []
    input_rows: list[dict[str, Any]] = []
    for link in _dual_links():
        raw_row = raw.iloc[link.raw_index]
        inputs = _model_inputs_for_link(link)
        input_rows.append(inputs)
        base_rows.append(
            {
                "id": link.episode_id,
                "episodeId": link.episode_id,
                "patientId": link.patient_id,
                "displayId": f"Episode {link.raw_index + 1} / Patient {link.patient_id}",
                "rawIndex": link.raw_index,
                "race": _clean_value(raw_row.get("RACE")),
                "gender": _clean_value(raw_row.get("GENDER")),
                "ageAtInduction": _clean_value(raw_row.get("AGE AT INDUCTION TX")),
                "biopsyDate": _clean_value(raw_row.get("DATE OF BIOPSY")),
                "yearActiveLn": _clean_value(raw_row.get("YEAR ACTIVE LN")),
                "inductionIntervalMonths": _clean_value(raw_row.get("MONTH INTERVAL TO INDUCTION TX")),
                "latestMarker": _clean_value(raw_row.get("CREAT 24 MONTH")),
                "clinicalInputs": {
                    feature: _clean_value(raw_row.get(feature))
                    for feature in [
                        "AGE AT INDUCTION TX",
                        "CREAT BASELINE",
                        "ALBUMIN BASELINE",
                        "C3 PRE TX",
                        "C4 PRETX",
                        "CHRONIC INDEX",
                        "ACTIVE INDEX",
                        "GLOBAL SCLEROSIS",
                        "MONTH INTERVAL TO INDUCTION TX",
                        "UPCI PRE TX",
                        "CKD",
                        "LA",
                        "RACE",
                        "ACE/ARB",
                        "AC KIDNEY INJURY INITIAL (AKI)",
                    ]
                },
                "inputs": inputs,
                "timeline": _timeline(raw_row),
                "timelineEvents": _timeline_events(raw_row),
                "recordedOutcomes": {
                    "ckd": _twin_bool(raw_row.get("CKD 24 MONTH"), 1.0),
                    "delayedRemission": _twin_bool(raw_row.get("CR 12 MTH PRED 10"), 0.0),
                    "relapse": _twin_bool(raw_row.get("RELAPSE WITHIN 12 MONTH"), 1.0),
                },
                "modelAvailability": {"ckd": True, "remission": True},
            }
        )

    ckd_outcomes = _batch_predict_outcomes(
        "CKD", "ckd", "model/catboost_ckd_model.pkl", _ckd_features(), _ckd_df(), input_rows
    )
    remission_outcomes = _batch_predict_outcomes(
        "Delayed remission",
        "remission",
        "model/catboost_remission_model.pkl",
        _remission_features(),
        _remission_df(),
        input_rows,
    )

    rows = []
    for base, ckd_outcome, remission_outcome in zip(base_rows, ckd_outcomes, remission_outcomes):
        review_priority = _review_priority([ckd_outcome, remission_outcome])
        prediction = {
            "schemaVersion": "2.1",
            "patientRef": base["episodeId"],
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "predictionKind": "summary",
            "predictionSource": "catboost",
            "shapSource": "local_shap",
            "thresholdMetadata": THRESHOLD_METADATA,
            "dataLinkageVersion": DATA_LINKAGE_VERSION,
            "inputValidation": {"missingRequiredFields": [], "invalidFields": [], "warnings": []},
            "outcomes": [ckd_outcome, remission_outcome],
            "reviewPriority": review_priority,
        }
        prediction["llmExplanation"] = explain_payload(prediction)
        rows.append(
            {
                **base,
                "prediction": prediction,
                "reviewPriority": review_priority,
            }
        )
    return rows


@lru_cache(maxsize=1)
def get_dashboard_payload() -> dict[str, Any]:
    raw = _raw_df()
    ckd = _ckd_df()
    remission = _remission_df()
    cohort_episodes = _cohort_episode_rows(raw) + list_added_episodes()
    return {
        "modules": MODULES,
        "dataSource": "synthetic_demo",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "dataQuality": linkage_audit(_episode_registry()),
        "thresholdMetadata": THRESHOLD_METADATA,
        "capabilities": {
            "cohort": True,
            "prediction": True,
            "localShap": True,
            "timeline": True,
            "twins": True,
            "researchExport": True,
        },
        "cohort": {
            "rawRecords": int(len(raw)),
            "uniquePatients": len({episode["patientId"] for episode in cohort_episodes}),
            "episodes": cohort_episodes,
            "ckdModelReadyRecords": int(len(ckd)),
            "remissionModelReadyRecords": int(len(remission)),
            "ckdDistribution": _distribution(ckd[CKD_TARGET]),
            "delayedRemissionDistribution": _distribution(1 - remission[REMISSION_TARGET]),
            "raceDistribution": _distribution(raw["RACE"]),
            "genderDistribution": _distribution(raw["GENDER"]),
            "summaryStats": _summary_stats(raw),
        },
        "patients": _patient_rows(),
        "featureLists": {"ckd": _ckd_features(), "remission": _remission_features()},
        "shapAssets": {
            "ckd": {
                "barPlot": "/api/assets/ckd_barplot.png",
                "dependencePlots": [
                    {"title": "Baseline creatinine", "src": "/api/assets/Dependence Plots/CKD_CREAT.png"},
                    {"title": "Lupus anticoagulant", "src": "/api/assets/Dependence Plots/CKD_LA.png"},
                    {"title": "Race code", "src": "/api/assets/Dependence Plots/CKD_RACE.png"},
                ],
            },
            "remission": {
                "barPlot": "/api/assets/remission_barplot.png",
                "dependencePlots": [
                    {"title": "Baseline CKD marker", "src": "/api/assets/Dependence Plots/Remission_CKD.png"},
                    {"title": "Global sclerosis", "src": "/api/assets/Dependence Plots/Remission_GLOBAL.png"},
                    {"title": "Induction interval", "src": "/api/assets/Dependence Plots/Remission_MONTH.png"},
                    {"title": "Race code", "src": "/api/assets/Dependence Plots/Remission_RACE.png"},
                ],
            },
        },
    }
