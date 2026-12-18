"""S10 tests: B21 no gap inference on partial crawls."""

from __future__ import annotations

import asyncio
from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.crawler import CrawlResult
from tools.scraper import parse_html_content


def test_b21_no_missing_systems_inferred_on_partial_crawl(monkeypatch):
    page = parse_html_content("https://example.pk/", "<html><body><p>Welcome</p></body></html>")
    source = WebsiteAnalyzerSource()
    monkeypatch.setattr(source.cache, "get", lambda *a, **kw: None)

    async def partial_crawl(*args, **kwargs):
        return CrawlResult(pages=[page], not_read=[{"url": "https://example.pk/contact", "outcome": "NOT_FOUND"}])

    monkeypatch.setattr("sources.layer_g_website.crawl_site", partial_crawl)
    company = EnrichedCompany(name="Example Co", website="https://example.pk", domain="example.pk", source_url="https://example.pk")
    res, _ = asyncio.run(source.enrich(company))
    assert res.raw_data["system_gap_matrix"]["missing_systems"] == []
