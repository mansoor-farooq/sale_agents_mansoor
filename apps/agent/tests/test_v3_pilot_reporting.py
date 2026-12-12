"""Offline regressions for honest v3 crawl coverage reporting."""

from bench.review.run_icp_v3 import _pages_read_urls


def test_pilot_uses_authoritative_pages_read_summary_key():
    crawl = {"pages_read": ["https://example.test/", "https://example.test/about"], "pages": []}
    assert _pages_read_urls(crawl) == [
        "https://example.test/",
        "https://example.test/about",
    ]


def test_pilot_keeps_legacy_pages_fixture_fallback():
    assert _pages_read_urls({"pages": ["https://example.test/contact"]}) == [
        "https://example.test/contact"
    ]
    assert _pages_read_urls({"pages_read": None, "pages": None}) == []
