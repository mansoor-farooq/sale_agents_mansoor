from __future__ import annotations

from datetime import datetime, timezone

from bs4 import BeautifulSoup

from tools.claims import build_page_evidence
from tools.page_facts import extract_claims
from tools.scraper import ScrapedPage


def _claims(text: str):
    return extract_claims(
        "https://millac.example/about",
        BeautifulSoup(f"<p>{text}</p>", "html.parser"),
        [],
        text,
        datetime.now(timezone.utc).isoformat(),
    )


def test_direct_first_party_certified_company_status_is_grounded_and_verified():
    text = "We are an ISO 9001 Certified Company."
    proposals = _claims(text)
    status = [claim for claim in proposals if claim["field"] == "entity_type"]

    assert len(status) == 1
    assert status[0]["value"] == "Company"
    assert status[0]["passage"] == text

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
    verified = next(claim for claim in evidence["claims"] if claim["field"] == "company.entity_type")
    assert verified["status"] == "VERIFIED"
    assert verified["excerpt"] == text


def test_relation_and_future_company_status_phrases_are_rejected():
    for text in (
        "Our company is a customer of a company.",
        "We are partnering with a company.",
        "We plan to be a company.",
    ):
        proposals = _claims(text)
        assert not any(claim["field"] == "entity_type" for claim in proposals)


def test_entity_status_alone_does_not_create_an_operation_claim():
    proposals = _claims("We are an ISO 9001 Certified Company.")
    assert any(claim["field"] == "entity_type" for claim in proposals)
    assert not any(claim["field"] == "operation" for claim in proposals)
