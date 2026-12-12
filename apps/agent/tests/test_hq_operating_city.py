from __future__ import annotations

from datetime import datetime, timezone

from bs4 import BeautifulSoup

from tools.claims import ClaimRecord, build_page_evidence
from tools.eligibility import IcpPolicy, evaluate_eligibility
from tools.page_facts import extract_claims
from tools.scraper import ScrapedPage


def _decision(text: str, cities: list[str]):
    proposals = extract_claims(
        "https://millac.example/about",
        BeautifulSoup(f"<p>{text}</p>", "html.parser"),
        [],
        text,
        datetime.now(timezone.utc).isoformat(),
    )
    page = ScrapedPage(
        url="https://millac.example/about",
        final_url="https://millac.example/about",
        text=text,
        raw_html=f"<p>{text}</p>",
        claims=proposals,
    )
    evidence = build_page_evidence(
        [page], org_id="org", company_id="millac.example", company_domain="millac.example"
    )
    claims = [ClaimRecord.model_validate(claim) for claim in evidence["claims"]]
    return claims, evaluate_eligibility(
        org_id="org",
        company_id="millac.example",
        claims=claims,
        policy=IcpPolicy(id="confirmed", version=1, confirmed=True, cities=cities),
        exclusion_checked=True,
    )


def test_hq_city_stays_scalar_and_located_site_becomes_operating_city():
    claims, decision = _decision(
        "Head office is located in Karachi. Located in suburban agricultural area of Lahore.",
        ["Lahore"],
    )

    assert {(claim.field, claim.value) for claim in claims if claim.status == "VERIFIED"} >= {
        ("company.city", "Karachi"),
        ("company.operating_city", "Lahore"),
    }
    e3 = next(rule for rule in decision.rules if rule.rule_id == "E3")
    assert e3.result == "PASS"


def test_head_office_location_remains_company_city():
    claims, _ = _decision("Head office is located in Karachi.", ["Karachi"])
    assert any(
        claim.field == "company.city" and claim.value == "Karachi" and claim.status == "VERIFIED"
        for claim in claims
    )
    assert not any(claim.field == "company.operating_city" for claim in claims)


def test_contradictory_hq_cities_remain_unknown():
    _, decision = _decision("Head office is located in Karachi. Registered office is in Lahore.", ["Karachi"])
    e8 = next(rule for rule in decision.rules if rule.rule_id == "E8")
    assert e8.result == "UNKNOWN"
    assert "company.city" in e8.reason
