import asyncio
from datetime import datetime, timezone

from bs4 import BeautifulSoup

from sources.layer_g_website import WebsiteAnalyzerSource
from tools.claims import build_page_evidence
from tools.crawler import CrawlLimits, crawl_site
from tools.page_facts import extract_claims
from tools.scraper import ScrapedPage


def test_fit_crawl_does_not_fetch_hyphenated_contact_paths():
    requested = []

    async def fetch(url, **kwargs):
        requested.append(url)
        return ScrapedPage(url=url, final_url=url, status_code=200, links=[
            "https://example.test/pk/our-management/",
            "https://example.test/board-of-directors/",
            "https://example.test/about-us/",
        ] if url.endswith("/") else [])

    asyncio.run(crawl_site("https://example.test/", fetch=fetch,
        limits=CrawlLimits(max_pages=5, max_depth=1, max_seconds=5, max_retries=0),
        excluded_paths=WebsiteAnalyzerSource.CONTACT_PATHS))
    assert requested == ["https://example.test/", "https://example.test/about-us"]


def test_visible_company_claims_use_source_sentence_and_negation_is_rejected():
    text = "Our company is a manufacturer of FMCG beverages. Our head office is located in Karachi. We do not distribute food."
    soup = BeautifulSoup(f"<p>{text}</p>", "html.parser")
    proposals = extract_claims("https://example.test/", soup, [], text, datetime.now(timezone.utc).isoformat())
    page = ScrapedPage(url="https://example.test/", final_url="https://example.test/", text=text, claims=proposals)
    claims = build_page_evidence([page], org_id="org", company_id="example.test", company_domain="example.test")["claims"]
    assert any(c["field"] == "company.city" and c["value"] == "Karachi" and c["status"] == "VERIFIED" for c in claims)
    assert any(c["field"] == "company.business_type" and c["value"] == "manufacturer" and c["status"] == "VERIFIED" for c in claims)
    assert not any(c["value"] == "distribute" for c in claims)


def test_metadata_claim_is_verified_against_original_html():
    html = '<meta content="Tapal Tea" property="og:site_name"/>'
    soup = BeautifulSoup(html, "html.parser")
    claims = extract_claims("https://example.test/", soup, [], "", datetime.now(timezone.utc).isoformat())
    page = ScrapedPage(url="https://example.test/", final_url="https://example.test/", raw_html=html, claims=claims)
    result = build_page_evidence([page], org_id="org", company_id="example.test", company_domain="example.test")
    assert result["claims"][0]["status"] == "VERIFIED"


def test_company_roles_and_operations_require_direct_subject_predicates():
    for text in ("Our company is a customer of a manufacturer.", "We are partnering with distributors.", "We are hiring for supply chain."):
        claims = extract_claims("https://example.test/", BeautifulSoup(f"<p>{text}</p>", "html.parser"), [], text, datetime.now(timezone.utc).isoformat())
        assert not any(c["field"] in {"business_type", "entity_type", "operation"} for c in claims)

    text = "Our company is a leading beverage manufacturer and we distribute beverages across Pakistan. Head office is located in Karachi."
    proposals = extract_claims("https://example.test/", BeautifulSoup(f"<p>{text}</p>", "html.parser"), [], text, datetime.now(timezone.utc).isoformat())
    page = ScrapedPage(url="https://example.test/", final_url="https://example.test/", text=text, claims=proposals)
    claims = build_page_evidence([page], org_id="org", company_id="example.test", company_domain="example.test")["claims"]
    for field in ("company.business_type", "company.entity_type", "company.operation", "company.city"):
        assert any(c["field"] == field and c["status"] == "VERIFIED" for c in claims)
