"""Expected-to-fail S1 reproductions; run explicitly before S2 fixes.

These tests live outside pytest's default tests/ path so the baseline gate still
measures the current product, while the failing expectations remain executable.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.crawler import CrawlLimits, CrawlResult, crawl_site
from tools.page_facts import extract_contact_evidence, merge_contact_evidence
from tools.scraper import ScrapedPage, parse_html_content


OBSERVED_AT = "2026-12-18T00:00:00+00:00"
FIXTURES = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "golden"


class MemoryCache:
    def get(self, *_args):
        return None

    def set(self, *_args):
        return None


def contacts(url: str, html: str):
    page = parse_html_content(url, html)
    return page, extract_contact_evidence(
        url=url, raw_html=page.raw_html, text=page.text, observed_at=OBSERVED_AT,
    )


def test_b1_footer_text_after_15000_characters_is_extracted():
    html = "<main>" + ("x " * 8500) + "</main><footer>Call 0300-1234567</footer>"
    _page, found = contacts("https://alpha.test/", html)
    assert any(item["field"] == "phone" and item["value"] == "0300-1234567" for item in found)


def test_b2_whatsapp_link_has_a_grounded_number():
    html = '<a href="https://wa.me/923001234567">WhatsApp us</a>'
    _page, found = contacts("https://alpha.test/contact", html)
    assert any(item["field"] == "whatsapp" and item["value"] == "+923001234567" for item in found)


def test_b3_jsonld_claim_keeps_a_verbatim_script_excerpt():
    html = '<script type="application/ld+json">{"@type":"Organization","name":"Alpha Foods","email":"info@alpha.test"}</script>'
    page = parse_html_content("https://alpha.test/", html)
    assert any(
        item["field"] == "email" and item["method"] == "json_ld"
        and item["passage"] and item["passage"] in html
        for item in page.claims
    )


def test_b4_parenthesized_pakistan_landline_is_extracted():
    _page, found = contacts("https://alpha.test/contact", "<p>Call (021) 3512 3456</p>")
    assert any(item["field"] == "phone" for item in found)


def test_b5_locations_page_is_followed_in_contact_mode():
    requested: list[str] = []

    async def fetch(url: str, **_kwargs):
        requested.append(url)
        return ScrapedPage(
            url=url, final_url=url, status_code=200,
            links=["https://alpha.test/locations"] if url == "https://alpha.test/" else [],
        )

    asyncio.run(crawl_site(
        "https://alpha.test/", fetch=fetch,
        limits=CrawlLimits(max_pages=5, max_depth=2, max_seconds=5, max_retries=0),
        official_path_markers=("contact", "about", "team"), strict_start_host=True,
    ))
    assert "https://alpha.test/locations" in requested


def test_b6_second_phone_is_already_retained_as_company_contact():
    _page, found = contacts(
        "https://alpha.test/contact",
        "<p>Call 0300-1234567 or 0301-2345678</p>",
    )
    merged = merge_contact_evidence(found)
    assert {item["value"] for item in merged if item["field"] == "phone"} == {
        "0300-1234567", "0301-2345678",
    }


def test_b23_cherish_live_snapshot_retains_whatsapp_and_both_phones():
    url = "https://www.cherishfoods.pk/contact-cherish-foods"
    html = (FIXTURES / "cherish-contact.html").read_text(encoding="utf-8")
    page = parse_html_content(url, html)
    page.observed_at = datetime.now(timezone.utc).isoformat()

    async def fake_crawl(*_args, **_kwargs):
        return CrawlResult(pages=[page])

    company = EnrichedCompany(name="Cherish Foods", website=url, domain="cherishfoods.pk", source_url=url)
    source = WebsiteAnalyzerSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    with patch("sources.layer_g_website.crawl_site", fake_crawl):
        result, _signals = asyncio.run(source.enrich(company))

    phones = {item["value"] for item in result.raw_data["website_contacts"] if item["field"] == "phone"}
    assert "+92-301-4627978" in phones
    assert "+92-3716502018" in phones
    assert result.main_email == "info@cherishfoods.pk"
    assert result.whatsapp_number == "+923716502018"
