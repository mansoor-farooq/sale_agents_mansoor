from __future__ import annotations

from tools.page_facts import merge_contact_evidence


def _phone(value: str, url: str) -> dict[str, str]:
    return {
        "field": "phone",
        "value": value,
        "source_url": url,
        "excerpt": f"Call {value}",
        "observed_at": "2026-12-12T00:00:00+00:00",
        "method": "tel",
    }


def test_local_and_international_pakistani_phone_formats_merge_with_all_sources():
    merged = merge_contact_evidence(
        [
            _phone("0301-4627978", "https://example.test/contact"),
            _phone("+92-3014627978", "https://example.test/about"),
            _phone("0371-6502018", "https://example.test/contact"),
            _phone("+92-3716502018", "https://example.test/about"),
        ]
    )

    assert len(merged) == 2
    assert {tuple(item["source_urls"]) for item in merged} == {
        ("https://example.test/contact", "https://example.test/about"),
    }
    assert all(len(item["excerpts"]) == 2 for item in merged)
