from __future__ import annotations

import re
import threading
import uuid
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from typing import Any

from .services import _patient_rows


PRESENTATION_SERVICE_VERSION = "presentation-alerts-v1"
_EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_LOCK = threading.Lock()
_SETTINGS: dict[str, Any] = {
    "email": "clinician@slecare.demo",
    "emailEnabled": True,
    "highPriorityOnly": True,
    "digestEnabled": False,
    "updatedAt": None,
}
_DELIVERIES: list[dict[str, Any]] = []


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


def get_notification_scenarios() -> dict[str, Any]:
    """Return deterministic booth scenarios backed by canonical high-priority episodes.

    These are deliberately not described as observed longitudinal events. The raw
    cohort does not contain a live monitoring stream from which such a transition
    could be established.
    """
    high_priority = sorted(
        (row for row in _patient_rows() if row["reviewPriority"]["band"] == "High"),
        key=lambda row: (
            row["reviewPriority"]["score"],
            row["reviewPriority"]["meanScore"],
        ),
        reverse=True,
    )[:3]
    generated_at = _utc_now()
    notifications = []
    for index, patient in enumerate(high_priority):
        priority = patient["reviewPriority"]
        current_score = float(priority["score"])
        previous_score = min(0.69, max(0.30, current_score - (0.18 + index * 0.02)))
        notifications.append(
            {
                "id": f"scenario-{patient['episodeId']}-{priority['triggerOutcome'].lower().replace(' ', '-')}",
                "kind": "high_priority_transition",
                "title": f"{priority['triggerOutcome']} requires review",
                "message": f"{patient['displayId']} entered the High review-priority band.",
                "episodeId": patient["episodeId"],
                "patientDisplayId": patient["displayId"],
                "triggerOutcome": priority["triggerOutcome"],
                "previousBand": "Moderate",
                "currentBand": "High",
                "previousScore": round(previous_score, 2),
                "currentScore": round(current_score, 2),
                "createdAt": _iso(generated_at - timedelta(minutes=6 + index * 19)),
                "read": index > 0,
                "source": "presentation_scenario",
            }
        )
    return {
        "serviceVersion": PRESENTATION_SERVICE_VERSION,
        "generatedAt": _iso(generated_at),
        "mode": "presentation",
        "notifications": notifications,
        "disclosure": "Simulated review-priority alerts for fictional episodes.",
    }


def get_notification_settings() -> dict[str, Any]:
    with _LOCK:
        settings = deepcopy(_SETTINGS)
        deliveries = deepcopy(_DELIVERIES[-5:])
    return {
        "serviceVersion": PRESENTATION_SERVICE_VERSION,
        "mode": "in_memory_presentation",
        "settings": settings,
        "recentDeliveries": list(reversed(deliveries)),
        "disclosure": "Demo preferences and test receipts live in server memory. Email delivery is simulated.",
    }


def save_notification_settings(payload: dict[str, Any]) -> dict[str, Any]:
    email = payload.get("email")
    if not isinstance(email, str) or not _EMAIL_PATTERN.fullmatch(email.strip()):
        raise ValueError("Enter a valid notification email address.")
    settings = {}
    for field, default in (("emailEnabled", True), ("highPriorityOnly", True), ("digestEnabled", False)):
        value = payload.get(field, default)
        if not isinstance(value, bool):
            raise ValueError(f"{field} must be a JSON boolean.")
        settings[field] = value
    with _LOCK:
        _SETTINGS.update(settings, email=email.strip(), updatedAt=_iso(_utc_now()))
    return get_notification_settings()


def create_test_delivery(payload: dict[str, Any]) -> dict[str, Any]:
    with _LOCK:
        email = payload.get("email", _SETTINGS["email"])
    if not isinstance(email, str) or not _EMAIL_PATTERN.fullmatch(email.strip()):
        raise ValueError("Enter a valid email address before sending a test alert.")
    now = _utc_now()
    delivery = {
        "id": f"demo-{uuid.uuid4().hex[:10]}",
        "recipient": email.strip(),
        "subject": "SLECare alert: CKD requires review",
        "status": "presentation_queued",
        "createdAt": _iso(now),
        "provider": "in_memory_presentation",
        "disclosure": "Recorded for the booth demonstration; no external email was sent.",
    }
    with _LOCK:
        _DELIVERIES.append(delivery)
    return {"serviceVersion": PRESENTATION_SERVICE_VERSION, "delivery": delivery}
