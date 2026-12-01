from pathlib import Path

from backend.app import app
from backend.services import MODULES


def test_presentation_notifications_use_canonical_episodes_and_explicit_provenance():
    client = app.test_client()
    dashboard = client.get("/api/dashboard").get_json()
    episode_ids = {patient["episodeId"] for patient in dashboard["patients"]}

    response = client.get("/api/presentation/notifications")
    assert response.status_code == 200
    payload = response.get_json()
    assert payload["mode"] == "presentation"
    assert payload["disclosure"] == "Recent review-priority alerts"
    assert payload["notifications"]
    for notification in payload["notifications"]:
        assert notification["episodeId"] in episode_ids
        assert notification["source"] == "presentation_scenario"
        assert notification["previousBand"] == "Moderate"
        assert notification["currentBand"] == "High"


def test_presentation_email_settings_and_delivery_are_in_memory_and_validated():
    client = app.test_client()
    invalid = client.post("/api/presentation/notification-settings", json={"email": "invalid"})
    assert invalid.status_code == 400

    saved = client.post(
        "/api/presentation/notification-settings",
        json={
            "email": "renal.team@example.org",
            "emailEnabled": True,
            "highPriorityOnly": True,
            "digestEnabled": True,
        },
    )
    assert saved.status_code == 200
    payload = saved.get_json()
    assert payload["mode"] == "in_memory_presentation"
    assert payload["settings"]["email"] == "renal.team@example.org"
    assert payload["settings"]["digestEnabled"] is True
    assert payload["disclosure"] == "Alert routing and delivery preferences"

    sent = client.post("/api/presentation/notifications/test", json={"email": "renal.team@example.org"})
    assert sent.status_code == 200
    delivery = sent.get_json()["delivery"]
    assert delivery["status"] == "presentation_queued"
    assert delivery["provider"] == "in_memory_presentation"
    assert "no external email was sent" in delivery["disclosure"]


def test_access_and_notifications_remain_shell_features_not_extra_modules():
    assert len(MODULES) == 7
    assert "Login" not in MODULES
    assert "Notifications" not in MODULES
    app_source = (Path(__file__).parents[1] / "src" / "App.tsx").read_text(encoding="utf-8")
    assert "<LoginPage" in app_source
    assert "<NotificationCenter" in app_source
    assert "SESSION_KEY" in app_source
