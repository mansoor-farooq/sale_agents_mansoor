"""Offline regressions for first-party address city evidence."""

from datetime import datetime, timezone

from bs4 import BeautifulSoup

from tools.claims import build_page_evidence
from tools.page_facts import extract_claims, jsonld_nodes
from tools.scraper import ScrapedPage


def _claims(text: str):
    html = f"<title>Fusion Beverages</title><p>{text}</p>"
    soup = BeautifulSoup(html, "html.parser")
    fetched_at = datetime.now(timezone.utc).isoformat()
    proposals = extract_claims("https://fusion.example/", soup, jsonld_nodes(soup), text, fetched_at)
    page = ScrapedPage(
        url="https://fusion.example/", final_url="https://fusion.example/",
        text=text, raw_html=html, claims=proposals,
    )
    return build_page_evidence(
        [page], org_id="org", company_id="fusion.example", company_domain="fusion.example"
    )["claims"]


def test_suite_no_address_break_still_verifies_karachi_from_head_office_excerpt():
    text = "Email info@fusionbeverages.com.pk. Head Office Suite No.\nST-1, A-2 Main Shara-e-Faisal, Karachi Pakistan."
    claims = _claims(text)
    city_claims = [claim for claim in claims if claim["field"] == "company.city"]
    assert any(claim["value"] == "Karachi" and claim["status"] == "VERIFIED" for claim in city_claims)
    assert any("Head Office Suite No." in claim["excerpt"] and "Karachi" in claim["excerpt"] for claim in city_claims)


def test_third_party_head_office_sentence_does_not_become_company_city():
    text = "Our customer's head office is in Karachi. Our head office is in Lahore."
    claims = _claims(text)
    city_values = {
        claim["value"]
        for claim in claims
        if claim["field"] == "company.city" and claim["status"] == "VERIFIED"
    }
    assert city_values == {"Lahore"}
