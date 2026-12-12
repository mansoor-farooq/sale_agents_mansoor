"""Offline regressions for explicit first-party address-block city evidence."""

from datetime import datetime, timezone

from bs4 import BeautifulSoup

from tools.claims import build_page_evidence
from tools.page_facts import extract_claims, jsonld_nodes
from tools.scraper import ScrapedPage


def _claims(text: str):
    html = f"<title>Shan Foods</title><footer>{text}</footer>"
    soup = BeautifulSoup(html, "html.parser")
    fetched_at = datetime.now(timezone.utc).isoformat()
    proposals = extract_claims("https://shan.example/", soup, jsonld_nodes(soup), text, fetched_at)
    page = ScrapedPage(
        url="https://shan.example/", final_url="https://shan.example/",
        text=text, raw_html=html, claims=proposals,
    )
    return build_page_evidence(
        [page], org_id="org", company_id="shan.example", company_domain="shan.example"
    )["claims"]


def test_sector_industrial_area_address_emits_verified_karachi_city():
    claims = _claims("29, Sector 23, Korangi Industrial Area, Karachi, Pakistan")
    city_claims = [claim for claim in claims if claim["field"] == "company.city"]
    assert any(claim["value"] == "Karachi" and claim["status"] == "VERIFIED" for claim in city_claims)
    assert any(
        claim["excerpt"] == "Sector 23, Korangi Industrial Area, Karachi, Pakistan"
        for claim in city_claims
    )


def test_bare_city_or_third_party_address_does_not_emit_company_city():
    claims = _claims(
        "Pakistan has offices in Karachi. Our customer's address is Sector 23, Karachi, Pakistan."
    )
    city_claims = [claim for claim in claims if claim["field"] == "company.city" and claim["status"] == "VERIFIED"]
    assert city_claims == []


def test_factory_address_is_operating_city_not_conflicting_hq_city():
    claims = _claims(
        "Head Office Plot 40, Sector 15, Korangi Industrial Area, Karachi. "
        "Factory 3 KM, Raiwind Manga Road, Industrial Area, Raiwind-Lahore, Pakistan."
    )
    hq = {
        claim["value"]
        for claim in claims
        if claim["field"] == "company.city" and claim["status"] == "VERIFIED"
    }
    operating = {
        claim["value"]
        for claim in claims
        if claim["field"] == "company.operating_city" and claim["status"] == "VERIFIED"
    }
    assert hq == {"Karachi"}
    assert "Lahore" in operating
