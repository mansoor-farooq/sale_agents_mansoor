"""Offline regressions for attributed FMCG company statements."""

from datetime import datetime, timezone
import json

from bs4 import BeautifulSoup

from tools.claims import build_page_evidence
from tools.page_facts import extract_claims, jsonld_nodes
from tools.scraper import ScrapedPage


NOW = datetime.now(timezone.utc).isoformat()


def _verified(text: str, company_name: str = "Shan Foods"):
    payload = {"@context": "https://schema.org", "@type": "Organization", "name": company_name}
    html = f'<script type="application/ld+json">{json.dumps(payload)}</script><p>{text}</p>'
    soup = BeautifulSoup(html, "html.parser")
    proposals = extract_claims("https://fmcg.example/about", soup, jsonld_nodes(soup), text, NOW)
    page = ScrapedPage(
        url="https://fmcg.example/about", final_url="https://fmcg.example/about",
        text=text, raw_html=html, claims=proposals,
    )
    return build_page_evidence(
        [page], org_id="org", company_id="fmcg.example", company_domain="fmcg.example"
    )["claims"]


def test_named_company_and_first_party_terms_are_verbatim_verified():
    text = (
        "Shan Foods is a leading manufacturer of spices. "
        "Shan Foods distributes food products across Pakistan. "
        "Tapal Tea ventured into exports. "
        "At Fusion, we are building more than just a beverage."
    )
    claims = _verified(text, company_name="Shan Foods")
    values = {(claim["field"], claim["value"].casefold()) for claim in claims if claim["status"] == "VERIFIED"}
    assert ("company.business_type", "manufacturer") in values
    assert ("company.entity_type", "manufacturer") in values
    assert ("company.industry", "spices") in values
    assert ("company.industry", "food") in values
    assert ("company.operation", "food products across pakistan") in values
    assert all(
        claim["excerpt"] in text
        for claim in claims
        if claim["status"] == "VERIFIED" and claim["field"].startswith("company.")
        and claim["field"] != "company.name"
    )


def test_tapal_style_company_statement_extracts_tea_and_exports_without_guessing_role():
    text = "Tapal Tea is the market leader of branded tea in Pakistan. Tapal Tea ventured into exports."
    claims = _verified(text, company_name="Tapal Tea")
    verified = [claim for claim in claims if claim["status"] == "VERIFIED"]
    assert any(claim["field"] == "company.industry" and claim["value"].casefold() == "tea" for claim in verified)
    assert any(claim["field"] == "company.operation" and claim["value"].casefold() == "exports" for claim in verified)
    assert not any(claim["field"] == "company.business_type" for claim in verified)


def test_first_party_operational_nouns_are_quoted_without_normalizing_them():
    text = "Our quality operations include production, packaging and distribution."
    claims = _verified(text)
    values = {
        claim["value"].casefold()
        for claim in claims
        if claim["field"] == "company.operation" and claim["status"] == "VERIFIED"
    }
    assert {"production", "packaging", "distribution"}.issubset(values)


def test_repeated_page_title_brand_can_attribute_a_direct_statement():
    text = "Fusion redefines the beverage industry in Pakistan. Fusion is an experience for food lovers."
    html = f"<title>Fusion baveragers</title><p>{text}</p>"
    soup = BeautifulSoup(html, "html.parser")
    proposals = extract_claims("https://fusion.example/", soup, [], text, NOW)
    assert any(item["field"] == "industry" and item["value"].casefold() == "beverage" for item in proposals)


def test_relation_future_and_product_heading_sentences_are_rejected():
    text = (
        "Shan Foods customers are manufacturers of spices. "
        "Shan Foods plans to export food. "
        "Shan Foods products are sold worldwide."
    )
    claims = _verified(text, company_name="Shan Foods")
    assert not any(
        claim["field"] in {"company.business_type", "company.entity_type", "company.industry", "company.operation"}
        and claim["status"] == "VERIFIED"
        for claim in claims
    )
