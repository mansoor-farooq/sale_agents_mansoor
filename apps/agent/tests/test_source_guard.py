from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from tools.scraper import parse_retry_after_seconds
from tools.source_guard import SourceGuard, is_source_runnable, sanitize_incident_text


def test_parse_retry_after_seconds():
    assert parse_retry_after_seconds("120") == 120
    assert parse_retry_after_seconds("0") == 1
    assert parse_retry_after_seconds(None) is None
    assert parse_retry_after_seconds("not-a-date") is None


def test_sanitize_incident_text_redacts_secrets():
    raw = "GET https://api.example.com/v1?api_key=secret12345&q=test Bearer abc.def.ghi"
    cleaned = sanitize_incident_text(raw)
    assert "secret12345" not in cleaned
    assert "abc.def.ghi" not in cleaned
    assert "[REDACTED]" in cleaned


def test_is_source_runnable_respects_kill_switch_pause_and_cooldown():
    now = datetime.now(timezone.utc)
    assert is_source_runnable({"isActive": True, "killSwitch": False, "permissionStatus": "APPROVED", "healthStatus": "HEALTHY"}, now) == (True, None)
    assert is_source_runnable({"isActive": True, "killSwitch": True}, now)[0] is False
    assert is_source_runnable({"isActive": True, "permissionStatus": "REVIEW_REQUIRED"}, now)[0] is False
    assert is_source_runnable({"isActive": True, "healthStatus": "PAUSED_INCIDENT"}, now)[0] is False
    future = (now + timedelta(minutes=5)).isoformat()
    assert is_source_runnable({"isActive": True, "retryAfterAt": future}, now)[0] is False


def test_source_guard_pauses_on_401_403_429(monkeypatch):
    guard = SourceGuard(org_id="org-1")
    events: list[dict] = []

    async def fake_report(source_code: str, event_type: str, **kwargs):
        if event_type == "ACCESS_PAUSED":
            guard.paused_codes.add(source_code)
        events.append({"source_code": source_code, "event_type": event_type, **kwargs})

    monkeypatch.setattr(guard, "report_event", fake_report)

    paused = asyncio.run(
        guard.handle_http_error("LAYER_E_SEARCH", 429, "Too Many Requests", retry_after_sec=60)
    )
    assert paused is True
    assert "LAYER_E_SEARCH" in guard.paused_codes
    assert events[0]["incident_type"] == "RATE_LIMITED"
    assert events[0]["retry_after_sec"] == 60

    not_paused = asyncio.run(
        guard.handle_http_error("LAYER_G_WEBSITE", 500, "Server error")
    )
    assert not_paused is False
    assert events[1]["event_type"] == "SYNC_FAILED"
