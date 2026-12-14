from __future__ import annotations

from pathlib import Path

from flask import Flask, Response, jsonify, request, send_file, send_from_directory
from werkzeug.exceptions import BadRequest, RequestEntityTooLarge, UnsupportedMediaType

from .cohort_intake import (
    MAX_IMPORT_BYTES,
    IntakeValidationError,
    add_single_episode,
    commit_import,
    preview_import,
    template_csv,
)
from .services import (
    ASSET_DIR,
    cohort_source_keys,
    find_patient_inputs,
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
# Allow multipart headers in addition to the file limit.
app.config["MAX_CONTENT_LENGTH"] = MAX_IMPORT_BYTES + 64 * 1024


def _json_body(*, allow_empty: bool = False) -> dict:
    if allow_empty and not request.get_data():
        return {}
    try:
        body = request.get_json()
    except (BadRequest, UnsupportedMediaType) as err:
        raise ValueError("Send a valid JSON object with Content-Type application/json.") from err
    if not isinstance(body, dict):
        raise ValueError("Request body must be a JSON object.")
    return body


def _object_field(body: dict, field: str) -> dict | None:
    if field not in body:
        return None
    value = body[field]
    if not isinstance(value, dict):
        raise ValueError(f"{field} must be a JSON object.")
    return value


def _episode_ref(body: dict) -> str | None:
    for field in ("episodeId", "patientRef"):
        value = body.get(field)
        if value is not None and (not isinstance(value, str) or not value.strip()):
            raise ValueError(f"{field} must be a nonempty string.")
    return body.get("episodeId") or body.get("patientRef")


@app.errorhandler(ValueError)
def _handle_value_error(err: ValueError):
    return jsonify({"error": "Invalid request", "detail": str(err)}), 400


@app.get("/api/dashboard")
def dashboard():
    return jsonify(get_dashboard_payload())


def _intake_error(err: IntakeValidationError, status: int = 400):
    return jsonify({"error": "Patient intake validation failed", "errors": err.errors}), status


@app.errorhandler(RequestEntityTooLarge)
def _handle_request_too_large(err: RequestEntityTooLarge):
    if request.endpoint == "preview_cohort_import":
        return _intake_error(
            IntakeValidationError([{"row": 1, "field": "file", "message": "File must be 2 MB or smaller"}]),
            status=413,
        )
    return jsonify({"error": "Invalid request", "detail": "Request body is too large."}), 413


def _intake_body() -> dict:
    try:
        return _json_body()
    except ValueError as err:
        raise IntakeValidationError([{"row": 1, "field": "body", "message": str(err)}]) from err


@app.post("/api/cohort/patients")
def add_cohort_patient():
    try:
        episode = add_single_episode(_intake_body(), source_keys=cohort_source_keys())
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
        content = uploaded.read(MAX_IMPORT_BYTES + 1)
        if len(content) > MAX_IMPORT_BYTES:
            raise RequestEntityTooLarge()
        preview = preview_import(uploaded.filename or "upload", content, source_keys=cohort_source_keys())
    except IntakeValidationError as err:
        return _intake_error(err)
    return jsonify(preview)


@app.post("/api/cohort/import/commit")
def commit_cohort_import():
    try:
        added = commit_import(_intake_body().get("previewToken"), source_keys=cohort_source_keys())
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
    patient_ref = _episode_ref(body)
    inputs = _object_field(body, "inputs")
    if not inputs and patient_ref:
        inputs = find_patient_inputs(patient_ref)
        if inputs is None:
            raise ValueError("Select a known episode or supply model-ready inputs.")
    return jsonify(predict_patient(inputs or {}, patient_ref, selected_target=body.get("target")))


@app.post("/api/simulate")
def simulate():
    body = _json_body()
    return jsonify(
        simulate_patient(
            _episode_ref(body),
            _object_field(body, "modifiedInputs") or {},
            _object_field(body, "baselineInputs"),
        )
    )


@app.post("/api/twins")
def twins():
    body = _json_body(allow_empty=True)
    clinical_inputs = _object_field(body, "clinicalInputs")
    legacy_inputs = _object_field(body, "inputs")
    return jsonify(
        find_twins(
            _episode_ref(body),
            clinical_inputs or legacy_inputs,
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
