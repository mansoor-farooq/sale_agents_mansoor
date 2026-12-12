"""Offline source-to-claim tests for website company-fit evidence."""

import json
import hashlib
from datetime import datetime, timedelta, timezone

from bs4 import BeautifulSoup

from tools.claims import ClaimRecord, build_page_evidence
from tools.eligibility import IcpPolicy, evaluate_company_fit, evaluate_eligibility
from tools.page_facts import extract_claims, jsonld_nodes
from tools.scraper import ScrapedPage


ORG = "tenant-extraction"
COMPANY = "buyer.example.test"


def _page(*, entity_type="Corporation", text="We operate a regional distribution network.", fetched_at=None):
    payload = {
        "@context": "https://schema.org",
        "@type": entity_type,
        "name": "Buyer Example",
        "industry": "FMCG",
        "businessType": "Distributor",
        "address": {"addressLocality": "Karachi"},
        "numberOfEmployees": {"value": 250},
    }
    html = f'<script type="application/ld+json">{json.dumps(payload)}</script><p>{text}</p>'
    soup = BeautifulSoup(html, "html.parser")
    proposals = extract_claims(
        "https://buyer.example.test/about",
        soup,
        jsonld_nodes(soup),
        text,
        fetched_at or datetime.now(timezone.utc).isoformat(),
    )
    return ScrapedPage(
        url="https://buyer.example.test/about",
        final_url="https://buyer.example.test/about",
        status_code=200,
        text=text,
        raw_html=html,
        claims=proposals,
    )


def _validated(page):
    return build_page_evidence(
        [page],
        org_id=ORG,
        company_id=COMPANY,
        company_domain=COMPANY,
    )


def test_explicit_jsonld_company_facts_and_first_party_operation_become_verified_claims():
    page = _page()
    evidence = _validated(page)
    claims = evidence["claims"]

    assert evidence["issues"] == []
    assert {(claim["field"], claim["value"]) for claim in claims} >= {
        ("company.entity_type", "Corporation"),
        ("company.city", "Karachi"),
        ("company.industry", "FMCG"),
        ("company.business_type", "Distributor"),
        ("company.employees", "250"),
        ("company.operation", "regional distribution network"),
    }
    assert all(claim["status"] == "VERIFIED" and claim["basis"] == "OBSERVED" for claim in claims)
    assert all(claim["org_id"] == ORG and claim["company_id"] == COMPANY for claim in claims)
    city = next(claim for claim in claims if claim["field"] == "company.city")
    assert city["excerpt"] in page.raw_html
    assert city["source_content_hash"] == hashlib.sha256(page.raw_html.encode()).hexdigest()
    assert "raw_html" not in page.to_dict()


def test_explicit_company_facts_can_pass_the_confirmed_fit_policy_without_contact_claims():
    claims = _validated(_page())["claims"]
    decision = evaluate_eligibility(
        org_id=ORG,
        company_id=COMPANY,
        claims=[ClaimRecord.model_validate(claim) for claim in claims],
        policy=IcpPolicy(
            id="confirmed-fmcg",
            version=1,
            confirmed=True,
            cities=["Karachi"],
            industries=["FMCG"],
            business_types=["Distributor"],
            target_services=["WMS"],
            operational_terms=["regional distribution network"],
            min_employees=100,
            named_person_required=True,
        ),
        exclusion_checked=False,
    )

    fit = evaluate_company_fit(decision)
    assert fit["status"] == "PASS"
    assert fit["contact_extraction_allowed"] is True


def test_schema_corporation_without_operation_stays_unknown_and_blocks_contacts():
    claims = [ClaimRecord.model_validate(claim) for claim in _validated(_page(text="We are a company."))["claims"]]
    decision = evaluate_eligibility(
        org_id=ORG,
        company_id=COMPANY,
        claims=claims,
        policy=IcpPolicy(id="confirmed-fmcg", version=1, confirmed=True),
        exclusion_checked=False,
    )

    e1 = next(rule for rule in decision.rules if rule.rule_id == "E1")
    fit = evaluate_company_fit(decision)
    assert e1.result == "UNKNOWN"
    assert e1.reason == "Schema type does not prove current operation"
    assert fit["status"] == "NEEDS_EVIDENCE"
    assert fit["contact_extraction_allowed"] is False


def test_stale_operation_statement_does_not_pass_e1():
    old_date = (datetime.now(timezone.utc) - timedelta(days=200)).isoformat()
    claims = [ClaimRecord.model_validate(claim) for claim in _validated(_page(fetched_at=old_date))["claims"]]
    decision = evaluate_eligibility(
        org_id=ORG,
        company_id=COMPANY,
        claims=claims,
        policy=IcpPolicy(id="confirmed-fmcg", version=1, confirmed=True),
        exclusion_checked=False,
    )

    e1 = next(rule for rule in decision.rules if rule.rule_id == "E1")
    assert e1.result == "UNKNOWN"


def test_generic_organization_schema_does_not_prove_operating_business():
    claims = _validated(_page(entity_type="Organization"))["claims"]

    assert not any(claim["field"] == "company.entity_type" for claim in claims)


def test_negated_planned_or_third_party_operation_text_does_not_become_a_company_claim():
    for text in (
        "We do not operate a regional distribution network.",
        "We plan to operate a regional distribution network.",
        "Our clients operate a regional distribution network.",
    ):
        claims = _validated(_page(text=text))["claims"]
        assert not any(claim["field"] == "company.operation" for claim in claims)
