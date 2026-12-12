"""Navigation labels must not become first-party operation evidence."""

from datetime import datetime, timezone
import json

from bs4 import BeautifulSoup

from tools.claims import build_page_evidence
from tools.page_facts import extract_claims, jsonld_nodes
from tools.scraper import ScrapedPage


def _verified_claims(text: str):
    payload = {"@context": "https://schema.org", "@type": "Organization", "name": "National Foods"}
    html = f'<script type="application/ld+json">{json.dumps(payload)}</script><p>{text}</p>'
    soup = BeautifulSoup(html, "html.parser")
    fetched_at = datetime.now(timezone.utc).isoformat()
    proposals = extract_claims("https://nfoods.example/", soup, jsonld_nodes(soup), text, fetched_at)
    page = ScrapedPage(
        url="https://nfoods.example/", final_url="https://nfoods.example/",
        text=text, raw_html=html, claims=proposals,
    )
    return build_page_evidence(
        [page], org_id="org", company_id="nfoods.example", company_domain="nfoods.example"
    )["claims"]


def test_manufacturing_facilities_navigation_heading_is_not_operation_claim():
    text = (
        "National Foods: Creating Foods To Enrich Lives Everywhere About Us "
        "Investor Relations Governance Media Our Foods Careers CSR & Sustainability "
        "Manufacturing Facilities Awards & Certifications Our Foods Made Easy."
    )
    claims = _verified_claims(text)
    assert not any(
        claim["field"] == "company.operation" and claim["status"] == "VERIFIED"
        for claim in claims
    )


def test_direct_first_party_operation_nouns_remain_verified():
    text = "Our quality operations include production, packaging and distribution."
    claims = _verified_claims(text)
    values = {
        claim["value"].casefold()
        for claim in claims
        if claim["field"] == "company.operation" and claim["status"] == "VERIFIED"
    }
    assert {"production", "packaging", "distribution"}.issubset(values)
