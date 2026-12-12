from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

from agents.a2_identity import IdentityResolutionAgent
from tools.domain_resolver import resolve_official_domain, score_domain_candidate
from tools.run_context import run_scope
from tools.scraper import OK, ScrapedPage


class MemoryCache:
    def __init__(self):
        self.values = {}

    def get(self, namespace, key):
        return self.values.get((namespace, key))

    def set(self, namespace, key, value, ttl_seconds=None):
        self.values[(namespace, key)] = value


def test_directory_or_marketplace_domain_is_rejected_with_reason():
    result = score_domain_candidate(
        {"name": "Alpha Foods", "primary_source": "LAYER_L_WIKIDATA"},
        "https://businesslist.pk/company/alpha-foods",
        ScrapedPage(url="https://businesslist.pk/company/alpha-foods", outcome=OK),
    )

    assert result["status"] == "REJECTED"
    assert result["candidate_domain"] == "businesslist.pk"
    assert "directory_social_job_or_marketplace_domain" in result["reasons"]
    assert result["official_domain"] is None


def test_trade_aggregator_and_marketplace_domains_are_rejected():
    for url in ("https://panjiva.com/company/alpha", "https://daraz.pk/alpha-foods"):
        result = score_domain_candidate(
            {"name": "Alpha Foods", "primary_source": "LAYER_L_WIKIDATA"},
            url,
            ScrapedPage(url=url, outcome=OK),
        )
        assert result["status"] == "REJECTED"
        assert "directory_social_job_or_marketplace_domain" in result["reasons"]


def test_weak_candidate_abstains_unknown_with_signal_reasons():
    result = score_domain_candidate(
        {"name": "Alpha Foods", "primary_source": "LAYER_L_WIKIDATA"},
        "https://alpha-example.pk/",
        ScrapedPage(
            url="https://alpha-example.pk/",
            final_url="https://alpha-example.pk/",
            outcome=OK,
            title="Welcome",
            text="Welcome to our website.",
        ),
    )

    assert result["status"] == "UNKNOWN"
    assert result["review_required"] is True
    assert result["score"] < 65
    assert "company_name_not_attributed_on_candidate_page" in result["reasons"]
    assert "score_below_confirmation_threshold" in result["reasons"]
    assert result["official_domain"] is None


def test_strong_first_party_candidate_passes_with_explainable_signals():
    company = {
        "name": "Alpha Foods",
        "primary_source": "LAYER_L_WIKIDATA",
        "ntn": "1234567-8",
        "full_address": "15 Korangi Industrial Area Karachi",
        "main_phone": "021-35000000",
    }
    page = ScrapedPage(
        url="https://alphafoods.pk/",
        final_url="https://alphafoods.pk/",
        outcome=OK,
        title="Alpha Foods",
        text="Alpha Foods NTN 1234567-8 15 Korangi Industrial Area Karachi 021-35000000",
        raw_html=(
            '<meta property="og:site_name" content="Alpha Foods">'
            '<script type="application/ld+json">'
            '{"@type":"Organization","name":"Alpha Foods"}'
            '</script>'
        ),
    )

    result = score_domain_candidate(company, "https://alphafoods.pk/", page)
    signal_codes = {signal["code"] for signal in result["signals"] if signal["matched"]}

    assert result["status"] == "PASS"
    assert result["candidate_domain"] == "alphafoods.pk"
    assert result["official_domain"] is None
    assert result["approval_status"] == "REVIEW_REQUIRED"
    assert {
        "name_match_title",
        "name_match_og_site_name",
        "name_match_jsonld_organization",
        "registry_identifier",
        "address_match",
        "phone_match",
        "redirect_host_stability",
    }.issubset(signal_codes)


def test_missing_source_website_abstains_without_slug_guess_or_paid_calls():
    fetch = AsyncMock()
    cache = MemoryCache()
    limiter = AsyncMock()

    with run_scope("org-a") as ledger:
        result = asyncio.run(
            resolve_official_domain(
                {"name": "Alpha Foods", "primary_source": "LAYER_L_WIKIDATA"},
                org_id="org-a",
                cache=cache,
                rate_limiter=limiter,
                fetch=fetch,
            )
        )

    assert result["status"] == "UNKNOWN"
    assert result["candidate_scores"] == []
    assert "slug_guessing_prohibited" in result["reasons"][0]
    fetch.assert_not_awaited()
    limiter.acquire.assert_not_awaited()
    assert ledger == {}


def test_candidate_cache_is_scoped_by_org():
    fetch = AsyncMock(
        return_value=ScrapedPage(
            url="https://alphafoods.pk/",
            final_url="https://alphafoods.pk/",
            outcome=OK,
            title="Alpha Foods",
            text="Alpha Foods NTN 1234567-8",
            raw_html='<meta property="og:site_name" content="Alpha Foods">',
        )
    )
    cache = MemoryCache()
    limiter = AsyncMock()
    company = {
        "name": "Alpha Foods",
        "primary_source": "LAYER_L_WIKIDATA",
        "website": "https://alphafoods.pk/",
        "ntn": "1234567-8",
    }

    asyncio.run(resolve_official_domain(company, org_id="org-a", cache=cache, rate_limiter=limiter, fetch=fetch))
    asyncio.run(resolve_official_domain(company, org_id="org-b", cache=cache, rate_limiter=limiter, fetch=fetch))

    assert fetch.await_count == 2
    assert len(cache.values) == 2


def test_a2_keeps_unknown_candidate_in_review_metadata_and_stops_website_crawl(monkeypatch):
    resolution = {
        "status": "UNKNOWN",
        "candidate_scores": [
            {
                "candidate_domain": "weak-example.pk",
                "candidate_url": "https://weak-example.pk/",
                "score": 20,
                "signals": [],
                "reasons": ["score_below_confirmation_threshold"],
            }
        ],
        "reasons": ["score_below_confirmation_threshold"],
        "review_required": True,
    }
    monkeypatch.setattr("agents.a2_identity.resolve_official_domain", AsyncMock(return_value=resolution))

    result = asyncio.run(
        IdentityResolutionAgent().arun(
            {
                "raw_companies": [
                    {
                        "name": "Alpha Foods",
                        "primary_source": "LAYER_L_WIKIDATA",
                        "website": "https://weak-example.pk/",
                        "source_url": "https://www.wikidata.org/entity/Q123",
                    }
                ],
            }
        )
    )

    company = result["deduplicated_companies"][0]
    assert company["website"] is None
    assert company["domain"] is None
    assert company["raw_data"]["domain_resolution"] == resolution
    assert company["raw_data"]["source_website_candidate"] == "https://weak-example.pk/"
    review_queue = result["stage_results"]["identity_resolve"]["domain_review_queue"]
    assert review_queue[0]["status"] == "UNKNOWN"
    assert review_queue[0]["approval_status"] == "PENDING_REVIEW"
