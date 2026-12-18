from __future__ import annotations

import asyncio

import pytest

from config import settings
from models.enums import EmailStatus
from tools import email_verify


def _probe(monkeypatch, codes):
    monkeypatch.setattr(email_verify, "_mx_host_sync", lambda d: "mx.example.test")
    seq = iter(codes)
    monkeypatch.setattr(email_verify, "_rcpt_code_sync", lambda *a: next(seq))
    return email_verify.smtp_probe_sync("sales@example.test", "example.test")


def test_random_recipient_rejected_and_real_accepted_is_verified(monkeypatch):
    assert _probe(monkeypatch, [550, 250])["status"] == EmailStatus.VERIFIED.value


def test_real_recipient_rejected_is_invalid(monkeypatch):
    assert _probe(monkeypatch, [550, 550])["status"] == EmailStatus.INVALID.value


def test_catch_all_server_is_never_verified(monkeypatch):
    assert _probe(monkeypatch, [250])["status"] == EmailStatus.CATCH_ALL.value


@pytest.mark.parametrize("codes", [[None], [450], [550, None], [550, 451]])
def test_blocked_greylisted_or_timeout_is_inconclusive(monkeypatch, codes):
    assert _probe(monkeypatch, codes) is None


def test_probe_is_off_by_default_and_falls_back_to_mx(monkeypatch):
    assert settings.EMAIL_SMTP_PROBE_ENABLED is False
    monkeypatch.setattr(email_verify, "_check_mx_sync", lambda d: (True, "mx_found"))
    called = []
    monkeypatch.setattr(email_verify, "smtp_probe_sync", lambda *a: called.append(a))
    out = asyncio.run(email_verify.verify_email("a@example.test", allow_paid=False))
    assert out["provider"] == "dns_mx_fallback" and not called


def test_enabled_probe_result_is_used_and_inconclusive_falls_back(monkeypatch):
    monkeypatch.setattr(settings, "EMAIL_SMTP_PROBE_ENABLED", True)
    monkeypatch.setattr(email_verify, "_check_mx_sync", lambda d: (True, "mx_found"))
    monkeypatch.setattr(email_verify, "smtp_probe_sync", lambda *a: {"status": "CATCH_ALL", "sub_status": "x"})
    assert asyncio.run(email_verify.verify_email("a@example.test", allow_paid=False))["provider"] == "smtp_rcpt_probe"
    monkeypatch.setattr(email_verify, "smtp_probe_sync", lambda *a: None)
    assert asyncio.run(email_verify.verify_email("a@example.test", allow_paid=False))["provider"] == "dns_mx_fallback"
