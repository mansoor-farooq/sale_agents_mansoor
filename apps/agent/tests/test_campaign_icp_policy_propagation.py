"""Regression tests for campaign ICP state propagation."""

import asyncio
from datetime import datetime, timezone
from typing import get_type_hints

from agents.a3_research import confirmed_icp_policy
from agents.a3_research import CompanyContactResearchAgent, CompanyResearchAgent
from orchestrator.nodes import CompanyFitGateAgent
from orchestrator.state import AgentState
from tools.claims import ClaimProposal, SourceDocument, validate_claim


NOW = datetime(2026, 12, 12, tzinfo=timezone.utc)


def _claim(company_id: str, field: str, value: str) -> dict:
    document = SourceDocument.from_text(
        org_id="org-1",
        company_id=company_id,
        url="https://buyer.example.test/about",
        text=value,
        retrieved_at=NOW,
    )
    proposal = ClaimProposal(
        org_id="org-1",
        company_id=company_id,
        subject_id=company_id,
        subject_type="COMPANY",
        field=field,
        value=value,
        source_document_id=document.id,
        excerpt=value,
        basis="OBSERVED",
    )
    return validate_claim(proposal, document, company_domain="buyer.example.test", now=NOW).model_dump(mode="json")


def _policy() -> dict:
    return {
        "id": "karachi-fmcg-v3",
        "version": 3,
        "confirmed": True,
        "cities": ["Karachi"],
        "industries": ["FMCG"],
        "business_types": [],
        "target_services": ["WMS"],
        "operational_terms": ["manufacturing"],
    }


def test_agent_state_schema_preserves_confirmed_icp_policy():
    hints = get_type_hints(AgentState)
    assert "icp_policy" in hints

    state = {"icp_policy": _policy()}
    policy = confirmed_icp_policy(state)
    assert policy is not None
    assert policy.id == "karachi-fmcg-v3"
    assert policy.confirmed is True


def test_company_fit_gate_consumes_the_propagated_policy():
    company = {
        "_company_key": "buyer.example.test",
        "id": "buyer-1",
        "name": "Buyer Example",
        "domain": "buyer.example.test",
        "website": "https://buyer.example.test",
        "raw_data": {
            "org_id": "org-1",
            "evidence_claims": [
                _claim("buyer-1", "company.entity_type", "operating_business"),
                _claim("buyer-1", "company.city", "Karachi"),
                _claim("buyer-1", "company.industry", "FMCG"),
                _claim("buyer-1", "company.operation", "manufacturing"),
            ],
            "evidence_sources": [],
            "evidence_issues": [],
        },
    }
    result = asyncio.run(CompanyFitGateAgent()._aexecute({
        "org_id": "org-1",
        "icp_policy": _policy(),
        "enriched_companies": [company],
    }))

    assert result["company_fit_enforced"] is True
    assert result["company_fit_by_company"]["buyer.example.test"]["icp_id"] == "karachi-fmcg-v3"
    assert result["contact_eligible_company_keys"] == ["buyer.example.test"]


def test_confirmed_campaign_always_runs_first_party_website_stage():
    class Cache:
        def should_refresh_company(self, _company):
            return True

    class Waterfall:
        def __init__(self):
            self.research_codes = None
            self.contact_codes = None

        async def enrich_company(self, company, **kwargs):
            if kwargs.get("contact_only"):
                self.contact_codes = kwargs.get("active_source_codes")
            else:
                self.research_codes = kwargs.get("active_source_codes")
            return company, []

    company = {
        "id": "buyer-2",
        "name": "Buyer Example",
        "domain": "buyer.example.test",
        "website": "https://buyer.example.test",
        "source_url": "https://buyer.example.test",
        "source_urls": ["https://buyer.example.test"],
        "primary_source": "LAYER_L_WIKIDATA",
        "raw_data": {"org_id": "org-1"},
    }
    waterfall = Waterfall()
    asyncio.run(CompanyResearchAgent(waterfall=waterfall, cache=Cache())._aexecute({
        "org_id": "org-1",
        "icp_policy": _policy(),
        "source_configs": [{"code": "LAYER_L_WIKIDATA", "isActive": True}],
        "deduplicated_companies": [company],
    }))
    assert waterfall.research_codes == {"LAYER_L_WIKIDATA", "LAYER_G_WEBSITE"}

    gated = {"contact_eligible_company_keys": ["buyer.example.test"], "enriched_companies": [company]}
    asyncio.run(CompanyContactResearchAgent(waterfall=waterfall, cache=Cache())._aexecute({
        "org_id": "org-1",
        "icp_policy": _policy(),
        "source_configs": [{"code": "LAYER_L_WIKIDATA", "isActive": True}],
        **gated,
    }))
    assert waterfall.contact_codes == {"LAYER_L_WIKIDATA", "LAYER_G_WEBSITE"}


def test_contact_research_records_per_company_outcome_for_eligible_and_ineligible_companies():
    class Cache:
        def should_refresh_company(self, _company):
            return True

    class Waterfall:
        async def enrich_company(self, company, **kwargs):
            assert kwargs["contact_only"] is True
            company.raw_data["website_contacts"] = [{"field": "email", "value": "public@example.test"}]
            return company, []

    eligible = {
        "id": "buyer-3", "name": "Buyer Example", "domain": "buyer.example.test",
        "website": "https://buyer.example.test", "source_url": "https://buyer.example.test",
        "source_urls": [], "primary_source": "LAYER_L_WIKIDATA", "raw_data": {},
        "_company_key": "buyer.example.test",
    }
    ineligible = {**eligible, "id": "buyer-4", "_company_key": "other.example.test"}
    result = asyncio.run(CompanyContactResearchAgent(waterfall=Waterfall(), cache=Cache())._aexecute({
        "org_id": "org-1", "contact_eligible_company_keys": ["buyer.example.test"],
        "enriched_companies": [eligible, ineligible],
    }))

    outcomes = result["contact_research_results_by_company"]
    assert outcomes["buyer.example.test"]["status"] == "PUBLIC_CONTACTS_FOUND"
    assert outcomes["other.example.test"]["status"] == "NOT_ELIGIBLE"


def test_contact_research_records_missing_website_without_calling_crawler():
    class Cache:
        def should_refresh_company(self, _company):
            return True

    class Waterfall:
        async def enrich_company(self, *_args, **_kwargs):
            raise AssertionError("company without website must not be crawled")

    company = {"id": "buyer-5", "name": "No Site", "domain": None, "website": None,
               "source_urls": [], "raw_data": {}, "_company_key": "no-site"}
    result = asyncio.run(CompanyContactResearchAgent(waterfall=Waterfall(), cache=Cache())._aexecute({
        "org_id": "org-1", "contact_eligible_company_keys": ["no-site"], "enriched_companies": [company],
    }))
    assert result["contact_research_results_by_company"]["no-site"]["status"] == "NO_WEBSITE"
