import io
import json
import zipfile
from pathlib import Path

import pytest
import numpy as np
import pandas as pd

from backend.app import app
from backend.data_registry import DataLinkageError, build_episode_registry, linkage_audit
from backend.services import (
    HIGH_SCORE_CUTOFF,
    LOW_SCORE_CUTOFF,
    MODULES,
    THRESHOLD_VERSION,
    _ckd_df,
    _ckd_features,
    _episode_registry,
    _patient_rows,
    _raw_df,
    _remission_model,
    _prepared_frame,
    _remission_df,
    _remission_features,
    _review_priority,
    _risk_category,
    predict_patient,
    synthetic_evaluation,
)


def test_canonical_linkage_audit_counts_and_regression_mapping():
    links = _episode_registry()
    audit = linkage_audit(links)
    assert audit["rawEpisodes"] == 1000
    assert _raw_df()["PATIENT ID"].str.startswith("SYN-").all()
    assert "source_episode_id" in _ckd_df() and "source_episode_id" in _remission_df()
    assert len(_ckd_features()) == 6
    assert len(_remission_features()) == 5
    assert audit == {
        "status": "verified",
        "version": "synthetic-episode-id-v1",
        "rawEpisodes": 1000,
        "ckdLinked": 920,
        "remissionLinked": 900,
        "dualLinked": 860,
        "unionLinked": 960,
        "targetAudit": "verified-synthetic-outcomes",
        "notes": audit["notes"],
    }
    raw = _raw_df()
    for link in links:
        episode = raw.iloc[link.raw_index]
        assert link.patient_id == episode["PATIENT ID"]
        if link.ckd_index is not None:
            assert _ckd_df().iloc[link.ckd_index]["CKD"] == episode["CKD 24 MONTH"]
        if link.remission_index is not None:
            assert _remission_df().iloc[link.remission_index]["CR_12_MTH_PRED_10"] == episode["CR 12 MTH PRED 10"]


def test_registry_fails_closed_when_source_shape_changes():
    with pytest.raises(DataLinkageError):
        build_episode_registry(_raw_df().iloc[:-1].copy(), _ckd_df(), _remission_df())


def test_registry_rejects_duplicate_episode_ids():
    ckd = _ckd_df().copy()
    ckd.at[1, "source_episode_id"] = ckd.at[0, "source_episode_id"]
    with pytest.raises(DataLinkageError, match="unique source episode IDs"):
        build_episode_registry(_raw_df(), ckd, _remission_df())


def test_verified_feature_and_missingness_parity():
    raw = _raw_df().set_index("source_episode_id")
    for spec, model_rows in zip(synthetic_evaluation()["models"], (_ckd_df(), _remission_df())):
        rows = model_rows.set_index("source_episode_id")
        observed = raw.loc[rows.index, spec["features"]]
        expected = observed.fillna(spec["trainMedians"])
        np.testing.assert_allclose(rows[spec["features"]], expected)
    assert _ckd_df()["source_episode_id"].nunique() == 920
    assert _remission_df()["source_episode_id"].nunique() == 900


def test_dual_patient_rows_are_canonical_and_unique():
    patients = _patient_rows()
    assert len(patients) == 860
    assert len({patient["episodeId"] for patient in patients}) == 860
    for patient in patients:
        raw = _raw_df().iloc[patient["rawIndex"]]
        raw_id = raw["PATIENT ID"]
        expected_id = str(int(raw_id)) if isinstance(raw_id, float) and raw_id.is_integer() else str(raw_id)
        assert patient["patientId"] == expected_id
        expected_creatinine = None if pd.isna(raw["CREAT BASELINE"]) else float(raw["CREAT BASELINE"])
        assert patient["timeline"][0]["creatinine"] == expected_creatinine


def test_prototype_threshold_boundaries_and_separate_outcome_review_priority():
    assert LOW_SCORE_CUTOFF == 0.30
    assert HIGH_SCORE_CUTOFF == 0.70
    assert _risk_category(0.2999) == "Low"
    assert _risk_category(0.30) == "Moderate"
    assert _risk_category(0.6999) == "Moderate"
    assert _risk_category(0.70) == "High"
    example = _review_priority([
        {"target": "CKD", "probability": 0.20, "topRiskDrivers": []},
        {"target": "Delayed remission", "probability": 0.72, "topRiskDrivers": []},
    ])
    assert example["band"] == "High"
    assert example["triggerOutcome"] == "Delayed remission"
    assert example["score"] == 0.72
    assert "not a third clinical prediction" in example["disclaimer"]
    for patient in _patient_rows():
        outcomes = patient["prediction"]["outcomes"]
        assert patient["prediction"]["predictionKind"] == "summary"
        assert patient["prediction"]["shapSource"] == "local_shap"
        maximum = max(outcome["probability"] for outcome in outcomes)
        assert patient["reviewPriority"]["score"] == round(maximum, 4)
        assert patient["reviewPriority"]["band"] == _risk_category(maximum)
        assert patient["reviewPriority"]["triggerOutcome"] in {"CKD", "Delayed remission"}
        assert "priority" not in patient


def test_prediction_rejects_incomplete_inputs_and_returns_score_metadata():
    with pytest.raises(ValueError):
        predict_patient({}, "manual")
    patient = _patient_rows()[0]
    result = predict_patient(patient["inputs"], patient["episodeId"])
    assert result["thresholdMetadata"]["version"] == THRESHOLD_VERSION
    assert result["shapSource"] == "local_shap"
    assert all(outcome["scoreKind"] == "uncalibrated_catboost_model_score" for outcome in result["outcomes"])
    assert [outcome["target"] for outcome in result["outcomes"]] == ["CKD", "Delayed remission"]
    _, frame = _prepared_frame("remission", _remission_features(), _remission_df(), patient["inputs"])
    delayed_score = round(float(_remission_model().predict_proba(frame)[0, 1]), 4)
    assert result["outcomes"][1]["probability"] == delayed_score
    assert patient["prediction"]["outcomes"][1]["probability"] == delayed_score
    for full, batch in zip(result["outcomes"], patient["prediction"]["outcomes"]):
        assert full["topRiskDrivers"] == batch["topRiskDrivers"]
        assert full["protectiveFactors"] == batch["protectiveFactors"]
    assert result["reviewPriority"]["triggerOutcome"] in {"CKD", "Delayed remission"}


def test_manual_prediction_runs_only_selected_model_with_its_required_inputs():
    patient = _patient_rows()[0]
    for target, features, outcome in (
        ("ckd", _ckd_features(), "CKD"),
        ("remission", _remission_features(), "Delayed remission"),
    ):
        inputs = {feature: patient["inputs"][feature] for feature in features}
        result = predict_patient(inputs, "manual case", selected_target=target)
        assert [item["target"] for item in result["outcomes"]] == [outcome]
        assert result["reviewPriority"] is None
        assert result["shapSource"] == "local_shap"
        assert result["inputValidation"]["missingRequiredFields"] == []
        with pytest.raises(ValueError, match="missing:"):
            predict_patient({key: value for key, value in inputs.items() if key != features[0]}, "manual case", selected_target=target)


def test_prediction_endpoint_rejects_unknown_model_target():
    response = app.test_client().post("/api/predict", json={"patientRef": "manual", "target": "unknown", "inputs": _patient_rows()[0]["inputs"]})
    assert response.status_code == 400


@pytest.mark.parametrize("route", ["/api/predict", "/api/simulate", "/api/twins"])
@pytest.mark.parametrize("body", ["{", "null", "[]"])
def test_model_routes_reject_malformed_and_non_object_json(route, body):
    response = app.test_client().post(route, data=body, content_type="application/json")
    assert response.status_code == 400
    assert "JSON object" in response.get_json()["detail"]


@pytest.mark.parametrize(
    ("route", "payload", "detail"),
    [
        ("/api/predict", {"inputs": []}, "inputs"),
        ("/api/predict", {"episodeId": 42}, "episodeId"),
        ("/api/predict", {"patientRef": "unknown-episode"}, "known episode"),
        ("/api/simulate", {"baselineInputs": []}, "baselineInputs"),
        ("/api/simulate", {"modifiedInputs": []}, "modifiedInputs"),
        ("/api/simulate", {"patientRef": "unknown-episode"}, "known episode"),
        ("/api/twins", {"clinicalInputs": []}, "clinicalInputs"),
        ("/api/twins", {"inputs": []}, "inputs"),
        ("/api/twins", {"patientRef": {}}, "patientRef"),
        ("/api/twins", {"episodeId": "unknown-episode"}, "known episode"),
        ("/api/twins", {"n": 3.5}, "whole number"),
        ("/api/twins", {"n": True}, "whole number"),
    ],
)
def test_model_routes_reject_invalid_request_fields(route, payload, detail):
    response = app.test_client().post(route, json=payload)
    assert response.status_code == 400
    assert detail in response.get_json()["detail"]


@pytest.mark.parametrize(
    ("feature", "value"),
    [
        ("CREAT BASELINE", True),
        ("CREAT BASELINE", float("inf")),
        ("CREAT BASELINE", "NaN"),
        ("RACE", 1.25),
        ("LA", 3),
        ("AC KIDNEY INJURY INITIAL (AKI)", -1),
        ("CKD", 2),
    ],
)
def test_prediction_rejects_invalid_model_values_before_frame_preparation(feature, value, monkeypatch):
    inputs = {**_patient_rows()[0]["inputs"], feature: value}

    def unexpected_frame(*args, **kwargs):
        pytest.fail("Rejected model inputs must never reach frame preparation")

    monkeypatch.setattr("backend.services._prepared_frame", unexpected_frame)
    response = app.test_client().post("/api/predict", json={"inputs": inputs})
    assert response.status_code == 400
    assert feature in response.get_json()["detail"]


def test_prediction_lookup_aliases_and_target_input_allow_zero_and_numeric_strings():
    client = app.test_client()
    patient = _patient_rows()[0]
    for field in ("episodeId", "patientRef"):
        response = client.post("/api/predict", json={field: patient["episodeId"]})
        assert response.status_code == 200
        assert response.get_json()["outcomes"] == patient["prediction"]["outcomes"]

    inputs = {feature: 0 for feature in _ckd_features()}
    numeric = client.post("/api/predict", json={"target": "ckd", "inputs": inputs})
    numeric_strings = client.post(
        "/api/predict", json={"target": "ckd", "inputs": dict.fromkeys(inputs, "0.0")}
    )
    assert numeric.status_code == numeric_strings.status_code == 200
    assert numeric.get_json()["outcomes"] == numeric_strings.get_json()["outcomes"]


def test_simulation_validates_modifications_and_uses_canonical_baseline():
    client = app.test_client()
    ref = _patient_rows()[0]["episodeId"]
    invalid = client.post("/api/simulate", json={"episodeId": ref, "modifiedInputs": {"CREAT BASELINE": True}})
    assert invalid.status_code == 400
    assert "CREAT BASELINE" in invalid.get_json()["detail"]
    valid = client.post("/api/simulate", json={"episodeId": ref, "modifiedInputs": {"CREAT BASELINE": "0"}})
    assert valid.status_code == 200
    result = valid.get_json()
    assert result["modifiedInputs"] == {"CREAT BASELINE": 0}
    assert result["baseline"]["outcomes"] == _patient_rows()[0]["prediction"]["outcomes"]
    assert len(result["deltas"]) == 2


def test_dashboard_contract_and_research_bundle():
    client = app.test_client()
    dashboard = client.get("/api/dashboard")
    assert dashboard.status_code == 200
    payload = dashboard.get_json()
    assert payload["dataSource"] == "synthetic_demo"
    assert payload["modules"] == MODULES
    assert len(payload["modules"]) == 7
    assert payload["dataQuality"]["dualLinked"] == 860
    cohort = payload["cohort"]
    assert cohort["uniquePatients"] == 900
    assert len(cohort["episodes"]) == 1000
    for outcome, unknown_count in (("remission12", 100), ("ckd24", 80), ("relapse24", 90)):
        values = [row["outcomes"][outcome] for row in cohort["episodes"]]
        assert True in values and False in values
        assert values.count(None) == unknown_count
    for assets in payload["shapAssets"].values():
        for url in [assets["barPlot"], *(plot["src"] for plot in assets["dependencePlots"])]:
            assert client.get(url).mimetype == "image/png"

    response = client.get("/api/exports/research-bundle.zip")
    assert response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(response.data)) as archive:
        expected = {
            "cohort_table1.csv",
            "outcome_distribution.csv",
            "aligned_risk_score_registry.csv",
            "shap_findings.txt",
            "methods_and_limitations.txt",
            "manifest.json",
        }
        assert set(archive.namelist()) == expected
        manifest = json.loads(archive.read("manifest.json"))
        assert manifest["thresholdMetadata"]["version"] == THRESHOLD_VERSION
        assert manifest["dataSource"] == "synthetic_demo"
        assert manifest["linkageAudit"]["dualLinked"] == 860
        limitations = archive.read("methods_and_limitations.txt").decode()
        assert "not calibrated patient outcome probabilities" in limitations
        registry = archive.read("aligned_risk_score_registry.csv").decode()
        assert "ckd_score_band" in registry
        assert "delayed_remission_score_band" in registry
        assert "review_priority_trigger_outcome" in registry


def test_frontend_contract_contains_safety_and_seven_module_wiring():
    app_source = (Path(__file__).parents[1] / "src" / "App.tsx").read_text(encoding="utf-8")
    assessment_source = (Path(__file__).parents[1] / "src" / "components" / "PatientRiskAssessment.tsx").read_text(encoding="utf-8")
    cohort_source = (Path(__file__).parents[1] / "src" / "components" / "CohortOverview.tsx").read_text(encoding="utf-8")
    intake_source = (Path(__file__).parents[1] / "src" / "components" / "PatientIntakeModal.tsx").read_text(encoding="utf-8")
    assert "<PatientRiskAssessment" in app_source
    assert "Model Sensitivity Explorer" in assessment_source
    assert "Uncalibrated model scores" in assessment_source
    assert "Prototype model-score band" not in app_source  # supplied by API metadata
    assert 'active === "Patient Twins"' in app_source
    assert "CKD score band" in app_source
    assert "Delayed-remission score band" in app_source
    assert "Review priority" in assessment_source
    assert "Today&apos;s priority queue" in app_source
    assert 'useState<"All" | RiskCategory>("High")' in app_source
    assert 'aria-label="Filter priority"' in app_source
    assert 'aria-label="Filter triggering outcome"' in app_source
    assert "Classification to filter" not in app_source
    assert "combinedRisk" not in app_source
    assert "CohortOverviewModule" in app_source
    assert "CKD assessment coverage" not in cohort_source
    assert "Complete dual assessment" not in cohort_source
    assert "Remission by 12 months" in cohort_source
    assert "CKD by 24 months" in cohort_source
    assert "Relapse within 24 months" in cohort_source
    assert "Kidney health over time" in cohort_source
    assert "Where outcomes differed" in cohort_source
    assert "Add patients" in cohort_source
    assert "Import spreadsheet" in intake_source
