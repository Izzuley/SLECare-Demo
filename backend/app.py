from __future__ import annotations

from pathlib import Path

from flask import Flask, Response, jsonify, request, send_file, send_from_directory

from .cohort_intake import (
    IntakeValidationError,
    add_single_episode,
    commit_import,
    preview_import,
    template_csv,
)
from .services import (
    ASSET_DIR,
    cohort_source_keys,
    find_twins,
    get_dashboard_payload,
    predict_patient,
    simulate_patient,
)
from .research_exports import build_research_bundle
from .presentation_services import (
    create_test_delivery,
    get_notification_scenarios,
    get_notification_settings,
    save_notification_settings,
)

app = Flask(__name__)


def _json_body() -> dict:
    """Parse the request JSON, tolerating empty/malformed bodies."""
    try:
        body = request.get_json(force=True, silent=True)
    except Exception:  # noqa: BLE001 - any parse failure becomes an empty body
        body = None
    return body if isinstance(body, dict) else {}


def _as_inputs(value: object) -> dict:
    return value if isinstance(value, dict) else {}


@app.errorhandler(ValueError)
def _handle_value_error(err: ValueError):
    return jsonify({"error": "Invalid request", "detail": str(err)}), 400


@app.get("/api/dashboard")
def dashboard():
    return jsonify(get_dashboard_payload())


def _intake_error(err: IntakeValidationError):
    return jsonify({"error": "Patient intake validation failed", "errors": err.errors}), 400


@app.post("/api/cohort/patients")
def add_cohort_patient():
    try:
        episode = add_single_episode(_json_body(), source_keys=cohort_source_keys())
    except IntakeValidationError as err:
        return _intake_error(err)
    get_dashboard_payload.cache_clear()
    return jsonify({"episode": episode, "dashboard": get_dashboard_payload()}), 201


@app.post("/api/cohort/import/preview")
def preview_cohort_import():
    uploaded = request.files.get("file")
    if uploaded is None:
        return _intake_error(IntakeValidationError([{"row": 1, "field": "file", "message": "Choose a CSV or XLSX file"}]))
    try:
        preview = preview_import(uploaded.filename or "upload", uploaded.read(), source_keys=cohort_source_keys())
    except IntakeValidationError as err:
        return _intake_error(err)
    return jsonify(preview)


@app.post("/api/cohort/import/commit")
def commit_cohort_import():
    try:
        added = commit_import(_json_body().get("previewToken", ""), source_keys=cohort_source_keys())
    except IntakeValidationError as err:
        return _intake_error(err)
    get_dashboard_payload.cache_clear()
    return jsonify({"addedCount": len(added), "episodes": added, "dashboard": get_dashboard_payload()}), 201


@app.get("/api/cohort/import-template.csv")
def cohort_import_template():
    return Response(
        template_csv(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=slecare-patient-import-template.csv"},
    )


@app.post("/api/predict")
def predict():
    body = _json_body()
    patient_ref = body.get("episodeId") or body.get("patientRef")
    inputs = _as_inputs(body.get("inputs"))
    if not inputs:
        from .services import find_patient_inputs

        inputs = find_patient_inputs(patient_ref) or {}
    return jsonify(predict_patient(inputs, patient_ref, selected_target=body.get("target")))


@app.post("/api/simulate")
def simulate():
    body = _json_body()
    return jsonify(
        simulate_patient(
            body.get("patientRef"),
            _as_inputs(body.get("modifiedInputs")),
            body.get("baselineInputs"),
        )
    )


@app.post("/api/twins")
def twins():
    body = _json_body()
    return jsonify(
        find_twins(
            body.get("episodeId") or body.get("patientRef"),
            _as_inputs(body.get("clinicalInputs") or body.get("inputs")),
            body.get("n", 12),
        )
    )


@app.get("/api/exports/research-bundle.zip")
def research_bundle():
    return send_file(
        build_research_bundle(),
        mimetype="application/zip",
        as_attachment=True,
        download_name="slecare-research-bundle.zip",
    )


@app.get("/api/presentation/notifications")
def presentation_notifications():
    return jsonify(get_notification_scenarios())


@app.get("/api/presentation/notification-settings")
def presentation_notification_settings():
    return jsonify(get_notification_settings())


@app.post("/api/presentation/notification-settings")
def update_presentation_notification_settings():
    return jsonify(save_notification_settings(_json_body()))


@app.post("/api/presentation/notifications/test")
def test_presentation_notification():
    return jsonify(create_test_delivery(_json_body()))


@app.get("/api/assets/<path:asset_path>")
def assets(asset_path: str):
    directory = Path(ASSET_DIR)
    return send_from_directory(directory, asset_path)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5001, debug=False, use_reloader=False)
