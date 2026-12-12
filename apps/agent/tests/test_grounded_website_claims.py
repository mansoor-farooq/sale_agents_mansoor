import asyncio
from unittest.mock import AsyncMock, patch

from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.crawler import CrawlResult
from tools.scraper import parse_html_content


class MemoryCache:
    def __init__(self):
        self.values = {}

    def get(self, namespace, key, *_args, **_kwargs):
        return self.values.get((namespace, key))

    def set(self, namespace, key, value, **_kwargs):
        self.values[(namespace, key)] = value


def _run(claims):
    url = "https://tea.example/about"
    page = parse_html_content(url, "<html><body><p>We make tea.</p></body></html>")
    page.final_url = url
    page.observed_at = "2026-12-12T08:00:00+00:00"
    page.claims = claims

    async def fake_crawl(_url, **_kwargs):
        return CrawlResult(pages=[page])

    company = EnrichedCompany(
        name="Tea Company",
        website="https://tea.example/",
        domain="tea.example",
        source_url="https://tea.example/",
        raw_data={"org_id": "org-a"},
    )
    source = WebsiteAnalyzerSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    with patch("sources.layer_g_website.crawl_site", fake_crawl):
        return asyncio.run(source.enrich(company, contact_extraction=False))[0]


def test_empty_excerpt_claim_is_dropped_and_issue_is_recorded():
    enriched = _run([{
        "field": "organization_name",
        "value": "Tea Company",
        "source_url": "https://tea.example/about",
        "passage": "",
        "method": "meta_tag",
        "fetched_at": "2026-12-12T08:00:00+00:00",
    }])
    assert enriched.raw_data["website_claims"] == []
    assert enriched.raw_data["website_claim_issues"][0]["field"] == "organization_name"


def test_exact_visible_excerpt_claim_is_retained():
    enriched = _run([{
        "field": "operation",
        "value": "make tea",
        "source_url": "https://tea.example/about",
        "passage": "We make tea.",
        "method": "company_statement",
        "fetched_at": "2026-12-12T08:00:00+00:00",
    }])
    assert len(enriched.raw_data["website_claims"]) == 1
    assert enriched.raw_data["website_claims"][0]["passage"] == "We make tea."
