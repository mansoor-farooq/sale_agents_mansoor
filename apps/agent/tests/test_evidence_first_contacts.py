from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.crawl_policy import CrawlPolicy
from tools.crawler import CrawlLimits, CrawlResult, crawl_site
from tools.page_facts import extract_contact_evidence, merge_contact_evidence
from tools.run_context import run_scope
from tools.scraper import OK, ROBOTS_DISALLOWED, ScrapedPage, parse_html_content


class MemoryCache:
    def __init__(self):
        self.values = {}

    def get(self, namespace, key):
        return self.values.get((namespace, key))

    def set(self, namespace, key, value, ttl_seconds=None):
        self.values[(namespace, key)] = value


def test_contacts_have_source_timestamp_and_verbatim_page_excerpt():
    raw_html = """<html><head><script type="application/ld+json">
    {"@type":"Organization","contactPoint":{"@type":"ContactPoint","email":"sales@alpha.test","telephone":"+92215550000"},
     "employee":{"@type":"Person","name":"Ali Raza","jobTitle":"Chief Executive Officer"}}
    </script></head><body><a href="mailto:info@alpha.test">Email</a>
    <a href="tel:+92215550001">Call us</a><div class="member"><h3>Sana Tariq</h3><p>Managing Director</p></div></body></html>"""
    page = parse_html_content("https://alpha.test/team", raw_html)
    observed_at = datetime.now(timezone.utc).isoformat()

    contacts = extract_contact_evidence(
        url=page.url, raw_html=page.raw_html, text=page.text, observed_at=observed_at
    )

    assert {contact["field"] for contact in contacts} == {"email", "phone", "person"}
    assert any(c["value"] == "sales@alpha.test" for c in contacts)
    assert any(c["value"] == "+92215550000" for c in contacts)
    assert any(c["value"] == "Ali Raza" and c["job_title"] == "Chief Executive Officer" for c in contacts)
    assert any(c["value"] == "Sana Tariq" and c["job_title"] == "Managing Director" for c in contacts)
    assert all(c["source_url"] == page.url and c["observed_at"] == observed_at for c in contacts)
    assert all(c["excerpt"] in page.text or c["excerpt"] in page.raw_html for c in contacts)


def test_contacts_without_verifiable_excerpt_or_observed_time_are_dropped():
    assert extract_contact_evidence(
        url="https://alpha.test/", raw_html="", text="info@alpha.test", observed_at=None
    ) == []
    assert extract_contact_evidence(
        url="https://alpha.test/", raw_html="", text="", observed_at="2026-12-11T00:00:00+00:00"
    ) == []


def test_name_and_title_in_separate_dom_blocks_are_not_paired():
    raw_html = "<section><div><h3>Ali Raza</h3></div><div><p>Chief Executive Officer</p></div></section>"
    page = parse_html_content("https://alpha.test/team", raw_html)

    contacts = extract_contact_evidence(
        url=page.url,
        raw_html=page.raw_html,
        text=page.text,
        observed_at=datetime.now(timezone.utc).isoformat(),
    )

    assert not [contact for contact in contacts if contact["field"] == "person"]


def test_duplicate_contacts_merge_sources_and_verbatim_excerpts():
    observed_at = "2026-12-11T00:00:00+00:00"
    first = extract_contact_evidence(
        url="https://alpha.test/",
        raw_html="<p>info@alpha.test</p>",
        text="info@alpha.test",
        observed_at=observed_at,
    )
    second = extract_contact_evidence(
        url="https://alpha.test/contact",
        raw_html='<a href="mailto:info@alpha.test">Contact</a>',
        text="Contact",
        observed_at=observed_at,
    )

    merged = merge_contact_evidence([*first, *second])

    assert len(merged) == 1
    assert merged[0]["value"] == "info@alpha.test"
    assert merged[0]["source_urls"] == ["https://alpha.test/", "https://alpha.test/contact"]
    assert {item["excerpt"] for item in merged[0]["excerpts"]} == {
        "info@alpha.test",
        'href="mailto:info@alpha.test"',
    }
    assert all(item["excerpt"] for item in merged[0]["excerpts"])


def test_same_page_duplicate_contact_keeps_distinct_evidence_excerpts():
    observed_at = "2026-12-11T00:00:00+00:00"
    raw_html = '<p>info@alpha.test</p><a href="mailto:info@alpha.test">Email</a>'
    observations = extract_contact_evidence(
        url="https://alpha.test/contact",
        raw_html=raw_html,
        text="info@alpha.test Email",
        observed_at=observed_at,
    )
    merged = merge_contact_evidence(observations)

    assert len(merged) == 1
    assert merged[0]["source_urls"] == ["https://alpha.test/contact"]
    assert len(merged[0]["excerpts"]) == 2


def test_official_site_paths_stay_on_host_and_honor_robots_and_crawl_policy(monkeypatch):
    requests: list[str] = []
    rate_calls: list[bool] = []

    async def before_fetch():
        rate_calls.append(True)

    async def fetch(url, **kwargs):
        requests.append(url)
        if url.endswith("/team"):
            return ScrapedPage(
                url=url,
                final_url=url,
                status_code=403,
                outcome=ROBOTS_DISALLOWED,
                scrape_method="robots_blocked",
            )
        if url.endswith("/sitemap.xml"):
            return ScrapedPage(
                url=url,
                final_url=url,
                status_code=200,
                outcome=OK,
                raw_html=(
                    "<urlset><url><loc>https://alpha.test/contact-us</loc></url>"
                    "<url><loc>https://alpha.test/products</loc></url>"
                    "<url><loc>https://outside.test/team</loc></url></urlset>"
                ),
            )
        return ScrapedPage(
            url=url,
            final_url=url,
            status_code=200,
            outcome=OK,
            links=[
                "https://alpha.test/about",
                "https://alpha.test/contact",
                "https://alpha.test/team",
                "https://alpha.test/products",
                "https://outside.test/team",
            ] if url == "https://alpha.test/" else [],
        )

    result = asyncio.run(
        crawl_site(
            "https://alpha.test/",
            fetch=fetch,
            limits=CrawlLimits(max_pages=10, max_depth=2, max_seconds=5, max_retries=0),
            official_paths=("/sitemap.xml", "/contact", "/about", "/team"),
            official_path_markers=("contact", "about", "team"),
            strict_start_host=True,
            before_fetch=before_fetch,
        )
    )

    assert set(requests) <= {
        "https://alpha.test/",
        "https://alpha.test/sitemap.xml",
        "https://alpha.test/contact",
        "https://alpha.test/about",
        "https://alpha.test/team",
        "https://alpha.test/contact-us",
    }
    assert "https://alpha.test/team" in requests
    assert "https://alpha.test/contact-us" in requests
    assert {
        "https://alpha.test/",
        "https://alpha.test/sitemap.xml",
        "https://alpha.test/contact",
        "https://alpha.test/about",
        "https://alpha.test/team",
    }.issubset(set(requests))
    assert "https://alpha.test/products" not in requests
    assert "https://outside.test/team" not in requests
    assert any(row["outcome"] == ROBOTS_DISALLOWED for row in result.not_read)
    assert result.complete is False
    assert all(getattr(page, "observed_at", None) for page in result.pages)
    assert len(rate_calls) == len(requests)

    monkeypatch.setattr(
        "tools.crawl_policy.check_url",
        lambda url: (CrawlPolicy.MANUAL_OR_LICENSED_ONLY, "terms_restrict_automation"),
    )
    blocked_requests: list[str] = []

    async def should_not_fetch(url, **kwargs):
        blocked_requests.append(url)
        return ScrapedPage(url=url, outcome=OK)

    blocked = asyncio.run(crawl_site("https://restricted.test/", fetch=should_not_fetch))
    assert blocked_requests == []
    assert blocked.not_read[0]["outcome"] == "POLICY_BLOCKED"
    monkeypatch.undo()

    async def redirect_official_host(url, **kwargs):
        return ScrapedPage(url=url, final_url="https://other.test/", status_code=200, outcome=OK)

    redirected = asyncio.run(
        crawl_site("https://alpha.test/", fetch=redirect_official_host, strict_start_host=True)
    )
    assert redirected.pages == []
    assert redirected.not_read[0]["outcome"] == "OFFICIAL_HOST_REDIRECT"


def test_contact_extraction_does_not_call_paid_providers():
    raw_html = '<a href="mailto:info@alpha.test">Email</a>'
    page = parse_html_content("https://alpha.test/contact", raw_html)
    with run_scope("org-a") as ledger:
        contacts = extract_contact_evidence(
            url=page.url,
            raw_html=page.raw_html,
            text=page.text,
            observed_at=datetime.now(timezone.utc).isoformat(),
        )

    assert contacts
    assert ledger == {}


def test_website_analyzer_wires_provenance_backed_contacts_and_official_paths():
    raw_html = '<a href="mailto:info@alpha.test">Email</a><p>Call 021-35061280</p>'
    page = parse_html_content("https://alpha.test/", raw_html)
    page.observed_at = "2026-12-11T00:00:00+00:00"

    async def fake_crawl(url, **kwargs):
        assert kwargs["official_paths"] == ("/sitemap.xml", "/contact", "/about", "/team")
        assert kwargs["strict_start_host"] is True
        return CrawlResult(pages=[page])

    source = WebsiteAnalyzerSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    company = EnrichedCompany(
        name="Alpha Foods",
        website="https://alpha.test/",
        domain="alpha.test",
        source_url="https://alpha.test/",
        raw_data={"org_id": "org-a"},
    )

    with patch("sources.layer_g_website.crawl_site", fake_crawl):
        enriched, _ = asyncio.run(source.enrich(company))

    contacts = enriched.raw_data["website_contacts"]
    assert enriched.main_email == "info@alpha.test"
    assert enriched.raw_data["website_emails"] == ["info@alpha.test"]
    assert {item["field"] for item in contacts} == {"email", "phone"}
    assert all(item["source_url"] == "https://alpha.test/" for item in contacts)
    assert all(item["observed_at"] == page.observed_at for item in contacts)
    assert all(item["excerpt"] in page.text or item["excerpt"] in page.raw_html for item in contacts)
