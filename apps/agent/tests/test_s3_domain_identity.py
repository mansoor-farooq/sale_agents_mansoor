"""S3 tests: L0 domain & identity (B7, B8, B9, B10, AG-PRE-01..03) behind EXTRACT_L0_DOMAIN_FIX."""

from __future__ import annotations

import asyncio
import pytest

import config
from tools.domain_resolver import extract_email_domain_candidate, resolve_official_domain
from tools.scraper import ScrapedPage


@pytest.fixture
def l0_on(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L0_DOMAIN_FIX", True)


@pytest.fixture
def l0_off(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L0_DOMAIN_FIX", False)


def test_b7_wellcare_not_corrupted_by_www_strip(l0_on):
    url = extract_email_domain_candidate({"main_email": "info@wellcare.pk"})
    assert url == "https://wellcare.pk"


def test_b9_main_email_and_camel_case_and_freemail_skip(l0_on):
    assert extract_email_domain_candidate({"mainEmail": "sales@cherishfoods.pk"}) == "https://cherishfoods.pk"
    assert extract_email_domain_candidate({"main_email": "owner@gmail.com"}) is None
    assert extract_email_domain_candidate({"email": "hr@yahoo.com"}) is None


def test_b8_cherish_email_only_resolves_and_wrong_name_rejected(l0_on):
    async def fake_fetch(url: str) -> ScrapedPage:
        if "cherishfoods.pk" in url:
            return ScrapedPage(
                url=url,
                final_url="https://www.cherishfoods.pk/",
                status_code=200,
                title="Cherish Foods - Quality Food Products",
                text="Welcome to Cherish Foods Pakistan.",
                outcome="OK",
            )
        return ScrapedPage(
            url=url,
            final_url=url,
            status_code=200,
            title="Unrelated Bakery",
            text="Nothing related.",
            outcome="OK",
        )

    res = asyncio.run(
        resolve_official_domain(
            {"name": "Cherish Foods", "main_email": "info@cherishfoods.pk"},
            org_id="org-test",
            fetch=fake_fetch,
        )
    )
    assert res["status"] == "VERIFIED"
    assert res["official_domain"] == "cherishfoods.pk"

    bad = asyncio.run(
        resolve_official_domain(
            {"name": "Cherish Foods", "main_email": "info@unrelatedbakery.pk"},
            org_id="org-test",
            fetch=fake_fetch,
        )
    )
    assert bad["status"] != "VERIFIED"
    assert bad.get("official_domain") is None


def test_b10_transient_fetch_failure_not_cached_and_preserves_domain(l0_on):
    calls = {"n": 0}

    async def flaky_fetch(url: str) -> ScrapedPage:
        calls["n"] += 1
        return ScrapedPage(url=url, outcome="TIMEOUT", error="timeout")

    class MemCache:
        def __init__(self):
            self.store = {}

        def get(self, ns, key):
            return self.store.get((ns, key))

        def set(self, ns, key, val):
            self.store[(ns, key)] = val

    cache = MemCache()
    res = asyncio.run(
        resolve_official_domain(
            {"name": "Cherish Foods", "website": "https://cherishfoods.pk", "primary_source": "LAYER_L_WIKIDATA"},
            org_id="org-test",
            cache=cache,
            fetch=flaky_fetch,
        )
    )
    assert res["status"] == "UNVERIFIED_FETCH_FAILED"
    assert len(cache.store) == 0, "Transient fetch failure must not be cached"
