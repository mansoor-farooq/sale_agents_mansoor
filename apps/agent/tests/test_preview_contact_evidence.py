from __future__ import annotations

import asyncio

from main import WebsitePreviewRequest, preview_website
from tools.crawl_policy import CrawlPolicy
from tools.crawler import CrawlResult
from tools.scraper import parse_html_content
from tools.page_facts import PHONE_REGEX, email_belongs_to


def test_dom_person_email_requires_name_match():
    assert email_belongs_to("Sara Ahmed", "sara.ahmed@fixture.test")
    assert not email_belongs_to("Sara Ahmed", "ali.khan@fixture.test")


def test_phone_regex_matches_pakistan_landline_area_codes():
    for phone in ("041-12345678", "042-12345678", "051-12345678"):
        assert PHONE_REGEX.search(phone)


def test_preview_returns_named_people_and_queues_official_paths(monkeypatch):
    page = parse_html_content(
        "https://alpha.test/",
        '<article><h2>Sara Ahmed</h2><p>Director</p><p>sara.ahmed@alpha.test</p></article>',
    )
    page.observed_at = "2026-12-12T00:00:00+00:00"
    captured = {}

    async def fake_crawl(*_args, **kwargs):
        captured.update(kwargs)
        return CrawlResult(pages=[page])

    monkeypatch.setattr("tools.crawl_policy.check_url", lambda _url: (CrawlPolicy.ALLOWED_AUTOMATED, ""))
    monkeypatch.setattr("tools.crawler.crawl_site", fake_crawl)
    result = asyncio.run(preview_website(WebsitePreviewRequest(url="https://alpha.test/")))
    person = next(item for item in result["contacts"] if item["field"] == "person")
    assert person["full_name"] == "Sara Ahmed"
    assert person["business_email"] == "sara.ahmed@alpha.test"
    assert person["source_url"] == "https://alpha.test/"
    assert {"/contact", "/about", "/team", "/careers", "/sitemap.xml"}.issubset(set(captured["guess_paths"]))


def test_preview_exports_only_verbatim_contacts_and_merges_source_urls(monkeypatch):
    first = parse_html_content(
        "https://alpha.test/",
        '<a href="mailto:info@alpha.test">info@alpha.test</a><p>Call 021-35061280</p>',
    )
    first.observed_at = "2026-12-12T00:00:00+00:00"
    second = parse_html_content(
        "https://alpha.test/contact",
        '<p>Call 021-35061280</p>',
    )
    second.observed_at = "2026-12-12T00:01:00+00:00"

    async def fake_crawl(*_args, **_kwargs):
        return CrawlResult(pages=[first, second])

    monkeypatch.setattr("tools.crawl_policy.check_url", lambda _url: (CrawlPolicy.ALLOWED_AUTOMATED, ""))
    monkeypatch.setattr("tools.crawler.crawl_site", fake_crawl)

    result = asyncio.run(preview_website(WebsitePreviewRequest(url="https://alpha.test/")))

    assert {item["field"] for item in result["contacts"]} == {"email", "phone"}
    assert all(item["source_url"] and item["excerpt"] and item["observed_at"] for item in result["contacts"])
    assert all(item["excerpt"] in first.raw_html or item["excerpt"] in first.text for item in result["contacts"])
    phone = next(item for item in result["contacts"] if item["field"] == "phone")
    assert phone["source_urls"] == ["https://alpha.test/", "https://alpha.test/contact"]


def test_preview_drops_legacy_contact_claim_without_verbatim_source(monkeypatch):
    page = parse_html_content("https://alpha.test/", "<p>Company information</p>")
    page.observed_at = "2026-12-12T00:00:00+00:00"
    page.claims = [
        {
            "field": "phone",
            "value": "021-35061280",
            "source_url": page.url,
            "passage": "",
        }
    ]

    async def fake_crawl(*_args, **_kwargs):
        return CrawlResult(pages=[page])

    monkeypatch.setattr("tools.crawl_policy.check_url", lambda _url: (CrawlPolicy.ALLOWED_AUTOMATED, ""))
    monkeypatch.setattr("tools.crawler.crawl_site", fake_crawl)

    result = asyncio.run(preview_website(WebsitePreviewRequest(url="https://alpha.test/")))

    assert result["contacts"] == []
