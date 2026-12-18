"""S6 tests: L3 crawl depth & markers (B5) behind EXTRACT_L3_CRAWL_V2."""

from __future__ import annotations

import asyncio
import config
from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.crawler import CrawlResult
from tools.scraper import parse_html_content


def test_s6_l3_flag_on_passes_expanded_markers_and_guess_paths(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L3_CRAWL_V2", True)
    captured = {}

    async def fake_crawl(website, **kwargs):
        captured.update(kwargs)
        page = parse_html_content("https://cherishfoods.pk/", "<html><body><p>Cherish</p></body></html>")
        return CrawlResult(pages=[page], not_read=[])

    source = WebsiteAnalyzerSource()
    monkeypatch.setattr("sources.layer_g_website.crawl_site", fake_crawl)
    monkeypatch.setattr(source.cache, "get", lambda *a, **kw: None)
    company = EnrichedCompany(name="Cherish Foods", website="https://cherishfoods.pk", domain="cherishfoods.pk", source_url="https://cherishfoods.pk")
    asyncio.run(source.enrich(company, contact_extraction=True))

    assert "locations" in captured["official_path_markers"]
    assert "leadership" in captured["official_path_markers"]
    assert "reach-us" in captured["official_path_markers"]
    assert len(captured["guess_paths"]) > 0


def test_s6_l3_flag_off_preserves_legacy_markers(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L3_CRAWL_V2", False)
    captured = {}

    async def fake_crawl(website, **kwargs):
        captured.update(kwargs)
        return CrawlResult(pages=[], not_read=[])

    source = WebsiteAnalyzerSource()
    monkeypatch.setattr("sources.layer_g_website.crawl_site", fake_crawl)
    monkeypatch.setattr(source.cache, "get", lambda *a, **kw: None)
    company = EnrichedCompany(name="Cherish Foods", website="https://cherishfoods.pk", domain="cherishfoods.pk", source_url="https://cherishfoods.pk")
    asyncio.run(source.enrich(company, contact_extraction=True))

    assert captured["official_path_markers"] == ("contact", "about", "team")
    assert captured["guess_paths"] == ()
