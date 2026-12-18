"""S5 tests: Failure visibility (B19 robots 5xx vs disallow, extraction_report)."""

from __future__ import annotations

import asyncio
import httpx

from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.crawler import CrawlResult
from tools.scraper import PoliteDomainController, parse_html_content


def test_b19_robots_5xx_distinguished_from_real_disallow(monkeypatch):
    limiter = PoliteDomainController(base_delay_sec=0.0)

    async def fake_503(url: str):
        return httpx.Response(503, text="Service Unavailable")

    monkeypatch.setattr(limiter, "_fetch_robots", fake_503)
    allowed, _ = asyncio.run(limiter.check_robots("https://unavailable.pk/contact"))
    assert allowed is False
    assert limiter.get_robots_status("https://unavailable.pk/contact") == "ROBOTS_UNAVAILABLE_5XX"

    limiter2 = PoliteDomainController(base_delay_sec=0.0)

    async def fake_disallow(url: str):
        return httpx.Response(200, text="User-agent: *\nDisallow: /contact\n")

    monkeypatch.setattr(limiter2, "_fetch_robots", fake_disallow)
    allowed2, _ = asyncio.run(limiter2.check_robots("https://disallow.pk/contact"))
    assert allowed2 is False
    assert limiter2.get_robots_status("https://disallow.pk/contact") == "ROBOTS_DISALLOW"


def test_s5_not_found_only_after_pages_read(monkeypatch):
    page = parse_html_content("https://example.pk/", "<html><body><p>Hello world</p></body></html>")
    source = WebsiteAnalyzerSource()
    company = EnrichedCompany(name="Example Co", website="https://example.pk", domain="example.pk", source_url="https://example.pk")

    async def fake_crawl(*args, **kwargs):
        return CrawlResult(pages=[page], not_read=[])

    monkeypatch.setattr("sources.layer_g_website.crawl_site", fake_crawl)
    monkeypatch.setattr(source.cache, "get", lambda *a, **kw: None)
    result, _ = asyncio.run(source.enrich(company))
    report = result.raw_data["extraction_report"]
    assert report["fields"]["email"]["status"] == "NOT_FOUND"
    assert report["fields"]["whatsapp"]["status"] == "NOT_FOUND"
    assert report["pages_read"] == ["https://example.pk/"]
