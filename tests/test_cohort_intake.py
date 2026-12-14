from __future__ import annotations

import io

import pytest
from openpyxl import Workbook

from backend.app import app
from backend.cohort_intake import (
    TEMPLATE_COLUMNS,
    MAX_IMPORT_BYTES,
    MAX_IMPORT_ROWS,
    IntakeValidationError,
    add_single_episode,
    commit_import,
    list_added_episodes,
    preview_import,
    reset_intake_state,
    template_csv,
)


@pytest.fixture(autouse=True)
def clean_intake_registry():
    reset_intake_state()
    yield
    reset_intake_state()


def valid_episode(**overrides):
    payload = {
        "patient_reference": "NEW-001",
        "active_ln_year": 2026,
        "ln_class": "III",
        "age_at_induction": 31,
        "remission_12_months": "Unknown",
        "ckd_24_months": "No",
        "relapse_24_months": "No",
        "proteinuria_baseline": 0.42,
        "creatinine_baseline": 88,
    }
    payload.update(overrides)
    return payload


def test_single_episode_is_normalized_and_process_local():
    episode = add_single_episode(valid_episode(), source_keys=set())
    assert episode["episodeId"] == "LN-ADDED-0001"
    assert episode["patientId"] == "NEW-001"
    assert episode["lnClass"] == "Class III"
    assert episode["outcomes"] == {"remission12": None, "ckd24": False, "relapse24": False}
    assert episode["entrySource"] == "manual"
    assert episode["assessmentStatus"] == "not_assessed"
    assert len(list_added_episodes()) == 1


def test_single_episode_rejects_invalid_fields_and_duplicate_key():
    with pytest.raises(IntakeValidationError) as invalid:
        add_single_episode(valid_episode(active_ln_year="soon", age_at_induction=-1), source_keys=set())
    fields = {error["field"] for error in invalid.value.errors}
    assert {"active_ln_year", "age_at_induction"} <= fields
    assert list_added_episodes() == []

    add_single_episode(valid_episode(), source_keys=set())
    with pytest.raises(IntakeValidationError) as duplicate:
        add_single_episode(valid_episode(patient_reference=" new-001 "), source_keys=set())
    assert duplicate.value.errors[0]["field"] == "episode"
    assert len(list_added_episodes()) == 1


def test_csv_preview_is_non_mutating_and_commit_is_all_or_nothing():
    csv_bytes = (
        "patient_reference,active_ln_year,ln_class,age_at_induction,remission_12_months\n"
        "BULK-1,2025,IV,28,Yes\n"
        "BULK-2,2024,III + V,35,No\n"
    ).encode()
    preview = preview_import("patients.csv", csv_bytes, source_keys=set())
    assert preview["valid"] is True
    assert preview["totalRows"] == 2
    assert preview["validRows"] == 2
    assert list_added_episodes() == []

    added = commit_import(preview["previewToken"], source_keys=set())
    assert len(added) == 2
    assert {episode["entrySource"] for episode in added} == {"spreadsheet_import"}
    assert len(list_added_episodes()) == 2


def test_invalid_import_reports_rows_and_commits_nothing():
    csv_bytes = (
        "patient_reference,active_ln_year,ln_class\n"
        "BULK-1,2025,IV\n"
        "BULK-2,2025,II\n"
    ).encode()
    preview = preview_import("patients.csv", csv_bytes, source_keys=set())
    assert preview["valid"] is False
    assert preview["validRows"] == 1
    assert preview["errors"][0]["row"] == 3
    assert preview["errors"][0]["field"] == "ln_class"
    assert "previewToken" not in preview
    assert list_added_episodes() == []


def test_template_contains_stable_accepted_headers():
    first_line = template_csv().splitlines()[0]
    assert first_line.split(",") == list(TEMPLATE_COLUMNS)


def test_intake_api_refreshes_dashboard_and_rejects_source_duplicate():
    client = app.test_client()
    before = client.get("/api/dashboard").get_json()

    created = client.post("/api/cohort/patients", json=valid_episode())
    assert created.status_code == 201
    payload = created.get_json()
    assert payload["episode"]["assessmentStatus"] == "not_assessed"
    assert len(payload["dashboard"]["cohort"]["episodes"]) == len(before["cohort"]["episodes"]) + 1

    duplicate = client.post(
        "/api/cohort/patients",
        json={
            "patient_reference": before["cohort"]["episodes"][0]["patientId"],
            "active_ln_year": before["cohort"]["episodes"][0]["yearActiveLn"],
            "ln_class": before["cohort"]["episodes"][0]["lnClass"],
        },
    )
    assert duplicate.status_code == 400
    assert duplicate.get_json()["errors"][0]["field"] == "episode"


def test_import_api_previews_then_commits_without_partial_mutation():
    client = app.test_client()
    upload = (
        "patient_reference,active_ln_year,ln_class\n"
        "API-BULK-1,2025,IV\n"
        "API-BULK-2,2024,III + V\n"
    ).encode()
    preview_response = client.post(
        "/api/cohort/import/preview",
        data={"file": (io.BytesIO(upload), "patients.csv")},
        content_type="multipart/form-data",
    )
    assert preview_response.status_code == 200
    preview = preview_response.get_json()
    assert preview["valid"] is True
    assert len(list_added_episodes()) == 0

    commit = client.post("/api/cohort/import/commit", json={"previewToken": preview["previewToken"]})
    assert commit.status_code == 201
    assert commit.get_json()["addedCount"] == 2
    assert len(list_added_episodes()) == 2

    template = client.get("/api/cohort/import-template.csv")
    assert template.status_code == 200
    assert template.mimetype == "text/csv"


def test_xlsx_preview_commit_and_token_reuse():
    client = app.test_client()
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(TEMPLATE_COLUMNS)
    sheet.append([valid_episode().get(field) for field in TEMPLATE_COLUMNS])
    content = io.BytesIO()
    workbook.save(content)
    workbook.close()
    content.seek(0)

    preview = client.post("/api/cohort/import/preview", data={"file": (content, "cohort.xlsx")})
    assert preview.status_code == 200
    assert not list_added_episodes()
    payload = {"previewToken": preview.get_json()["previewToken"]}
    assert client.post("/api/cohort/import/commit", json=payload).status_code == 201
    assert client.post("/api/cohort/import/commit", json=payload).status_code == 400
    assert len(list_added_episodes()) == 1


def test_import_rejects_size_and_row_limits_without_mutating_the_registry():
    client = app.test_client()
    for size in (MAX_IMPORT_BYTES + 1, MAX_IMPORT_BYTES + 128 * 1024):
        response = client.post(
            "/api/cohort/import/preview", data={"file": (io.BytesIO(b"x" * size), "cohort.csv")}
        )
        assert response.status_code == 413
        assert "2 MB" in response.get_json()["errors"][0]["message"]

    rows = ["patient_reference,active_ln_year,ln_class"]
    rows.extend(f"TEST-{n},2026,III" for n in range(MAX_IMPORT_ROWS + 1))
    content = io.BytesIO("\n".join(rows).encode())
    response = client.post("/api/cohort/import/preview", data={"file": (content, "cohort.csv")})
    assert response.status_code == 400
    assert "500 rows" in response.get_json()["errors"][0]["message"]
    assert not list_added_episodes()


def test_intake_routes_keep_field_errors_for_invalid_request_types():
    client = app.test_client()
    for url in ("/api/cohort/patients", "/api/cohort/import/commit"):
        response = client.post(url, json=[])
        assert response.status_code == 400
        assert response.get_json()["errors"][0]["field"] == "body"
    response = client.post("/api/cohort/import/commit", json={"previewToken": []})
    assert response.status_code == 400
    assert response.get_json()["errors"][0]["field"] == "previewToken"
    response = client.post("/api/cohort/patients", json=valid_episode(patient_reference={}, age_at_induction=True))
    assert response.status_code == 400
    assert {error["field"] for error in response.get_json()["errors"]} == {"patient_reference", "age_at_induction"}
    assert not list_added_episodes()
