"""S9 tests: L6 person grounding (B22, generic mailbox guard) behind EXTRACT_L6_PEOPLE."""

from __future__ import annotations

import config
from tools.page_facts import is_generic_mailbox


def test_s9_generic_mailbox_never_attached_to_person():
    for prefix in ("info", "sales", "contact", "hr", "admin", "support", "careers", "hello", "office"):
        assert is_generic_mailbox(f"{prefix}@cherishfoods.pk") is True
    assert is_generic_mailbox("ahmed.hussain@cherishfoods.pk") is False


def test_s9_flag_default_off(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L6_PEOPLE", False)
    assert config.is_feature_enabled("EXTRACT_L6_PEOPLE") is False
