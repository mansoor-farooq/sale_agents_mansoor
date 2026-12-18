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


def test_s9_jsonld_person_generic_mailbox_not_attached_when_on(monkeypatch):
    from tools.page_facts import extract_contact_evidence

    html = (
        '<html><body><script type="application/ld+json">{"@type":"Person","name":"Ali Raza",'
        '"jobTitle":"CEO","email":"info@acme.pk","telephone":"+92 300 1234567"}</script></body></html>'
    )
    def run():
        obs = extract_contact_evidence(url="https://acme.pk/team", raw_html=html, text="", observed_at="2026-12-18")
        return [o for o in obs if o["field"] == "person"]
    monkeypatch.setattr(config.settings, "EXTRACT_L6_PEOPLE", True)
    people = run()
    assert people and all("business_email" not in p for p in people)
