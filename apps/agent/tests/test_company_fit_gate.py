"""Offline regressions for the confirmed campaign company-fit gate."""

import asyncio
from datetime import datetime, timezone

from models.company import EnrichedCompany, RawCompany
from agents.a3_research import CompanyContactResearchAgent, CompanyResearchAgent
from orchestrator.nodes import CompanyFitGateAgent
from tools.crawler import CrawlLimits, CrawlResult, crawl_site
from tools.claims import ClaimProposal, SourceDocument, validate_claim
from tools.eligibility import IcpPolicy
from tools.scraper import ScrapedPage
from sources.layer_g_website import WebsiteAnalyzerSource


NOW = datetime(2026, 12, 10, tzinfo=timezone.utc)
ORG = "tenant-company-fit"


def _claim(company_id: str, field: str, value: str, *, basis: str = "OBSERVED") -> dict:
    url = "https://fit.example.test/about"
    document = SourceDocument.from_text(
        org_id=ORG,
        company_id=company_id,
        url=url,
        text=value,
        retrieved_at=NOW,
    )
    proposal = ClaimProposal(
        org_id=ORG,
        company_id=company_id,
        subject_id=company_id,
        subject_type="COMPANY",
        field=field,
        value=value,
        source_document_id=document.id,
        excerpt=value,
        basis=basis,
    )
    return validate_claim(proposal, document, company_domain="fit.example.test", now=NOW).model_dump(mode="json")


def _company(key: str, claims: list[dict]) -> dict:
    company_id = key
    row = RawCompany(
        id=company_id,
        name=company_id,
        domain=f"{company_id}.example.test",
        website=f"https://{company_id}.example.test",
        source_url=f"https://{company_id}.example.test",
        raw_data={"org_id": ORG, "evidence_claims": claims, "evidence_sources": [], "evidence_issues": []},
    ).model_dump(mode="json")
    row["_company_key"] = key
    return row


def _policy(**overrides) -> dict:
    values = {
        "id": "confirmed-pilot",
        "version": 2,
        "confirmed": True,
        "cities": ["Karachi"],
        "industries": ["Textile"],
        "target_services": ["WMS"],
        "operational_terms": ["distribution network"],
        "named_person_required": False,
    }
    return IcpPolicy(**{**values, **overrides}).model_dump(mode="json")


def _complete_claims(key: str) -> list[dict]:
    return [
        _claim(key, "company.entity_type", "operating_business"),
        _claim(key, "company.city", "Karachi"),
        _claim(key, "company.industry", "Textile"),
        _claim(key, "company.operation", "distribution network"),
        # E7/contact evidence is deliberately absent; fit must not depend on it.
    ]


def _run_gate(state: dict) -> dict:
    return asyncio.run(CompanyFitGateAgent()._aexecute(state))


def test_confirmed_policy_passes_only_on_current_observed_company_facts_without_contacts():
    state = _run_gate({
        "org_id": ORG,
        "icp_policy": _policy(),
        "enriched_companies": [_company("fit", _complete_claims("fit"))],
    })

    assert state["company_fit_by_company"]["fit"]["status"] == "PASS"
    assert state["contact_eligible_company_keys"] == ["fit"]
    assert state["enriched_companies"][0]["raw_data"]["company_fit_gate"]["icp_version"] == 2


def test_missing_or_non_observed_company_facts_stay_needs_evidence_and_block_contacts():
    claims = [
        _claim("missing", "company.entity_type", "operating_business"),
        _claim("missing", "company.city", "Karachi", basis="USER_ENTERED"),
        _claim("missing", "company.industry", "Textile"),
        _claim("missing", "company.operation", "distribution network"),
    ]
    state = _run_gate({"org_id": ORG, "icp_policy": _policy(), "enriched_companies": [_company("missing", claims)]})

    assert state["company_fit_by_company"]["missing"]["status"] == "NEEDS_EVIDENCE"
    assert state["contact_eligible_company_keys"] == []


def test_observed_company_fit_mismatch_is_rejected():
    claims = _complete_claims("outside")
    claims[1] = _claim("outside", "company.city", "Lahore")
    state = _run_gate({"org_id": ORG, "icp_policy": _policy(), "enriched_companies": [_company("outside", claims)]})

    assert state["company_fit_by_company"]["outside"]["status"] == "REJECTED"
    assert state["contact_eligible_company_keys"] == []


def test_contact_evidence_conflict_does_not_change_company_fit():
    claims = [
        *_complete_claims("contact-conflict"),
        _claim("contact-conflict", "company.email", "first@contact-conflict.example.test"),
        _claim("contact-conflict", "company.email", "second@contact-conflict.example.test"),
    ]
    state = _run_gate({
        "org_id": ORG,
        "icp_policy": _policy(),
        "enriched_companies": [_company("contact-conflict", claims)],
    })

    assert state["company_fit_by_company"]["contact-conflict"]["status"] == "PASS"
    assert state["contact_eligible_company_keys"] == ["contact-conflict"]


def test_exact_domain_suppression_blocks_company_fit_contact_eligibility():
    state = _run_gate({
        "org_id": ORG,
        "icp_policy": _policy(),
        "exclusion_entries": [{"entryType": "DOMAIN", "value": "fit.example.test", "reason": None}],
        "enriched_companies": [_company("fit", _complete_claims("fit"))],
    })

    assert state["company_fit_by_company"]["fit"]["status"] == "REJECTED"
    assert state["company_fit_by_company"]["fit"]["suppressed"] is True
    assert state["contact_eligible_company_keys"] == []


def test_absent_unconfirmed_or_malformed_policy_keeps_legacy_ungated_route():
    company = _company("legacy", [])
    for policy in (None, {"confirmed": False}, {"confirmed": True, "version": 0}):
        state = {"org_id": ORG, "enriched_companies": [company]}
        if policy is not None:
            state["icp_policy"] = policy
        result = _run_gate(state)
        assert result["company_fit_enforced"] is False
        assert result["contact_eligible_company_keys"] == ["legacy"]
        assert result["company_fit_by_company"]["legacy"]["status"] == "LEGACY_UNGATED"
        assert "company_fit_gate" not in result["enriched_companies"][0]["raw_data"]


def test_a3_company_pass_runs_without_contact_mode_and_post_gate_visits_only_pass_rows():
    class Cache:
        def should_refresh_company(self, _company):
            return True

    class Waterfall:
        def __init__(self):
            self.calls = []

        async def enrich_company(self, company, **kwargs):
            self.calls.append((company.name, kwargs.get("company_fit_only", False), kwargs.get("contact_only", False)))
            return company, []

    fit = _company("fit", _complete_claims("fit"))
    unknown = _company("unknown", [])
    waterfall = Waterfall()
    researched = asyncio.run(CompanyResearchAgent(waterfall=waterfall, cache=Cache())._aexecute({
        "org_id": ORG,
        "icp_policy": _policy(),
        "config": {"salesOnly": True},
        "deduplicated_companies": [fit, unknown],
    }))
    assert all(company_fit_only and not contact_only for _, company_fit_only, contact_only in waterfall.calls)

    gated = _run_gate({
        "org_id": ORG,
        "icp_policy": _policy(),
        "enriched_companies": researched["enriched_companies"],
    })
    contact_waterfall = Waterfall()
    completed = asyncio.run(CompanyContactResearchAgent(waterfall=contact_waterfall, cache=Cache())._aexecute({
        "org_id": ORG,
        "icp_policy": _policy(),
        "contact_eligible_company_keys": gated["contact_eligible_company_keys"],
        "enriched_companies": gated["enriched_companies"],
    }))

    assert [name for name, _, _ in contact_waterfall.calls] == ["fit"]
    assert all(contact_only and not company_fit_only for _, company_fit_only, contact_only in contact_waterfall.calls)
    assert [company["_company_key"] for company in completed["enriched_companies"]] == [
        "fit.example.test", "unknown.example.test"
    ]


def test_legacy_a3_still_requests_the_original_full_waterfall():
    class Cache:
        def should_refresh_company(self, _company):
            return True

    class Waterfall:
        def __init__(self):
            self.calls = []

        async def enrich_company(self, company, **kwargs):
            self.calls.append(kwargs)
            return company, []

    waterfall = Waterfall()
    company = _company("legacy", [])
    result = asyncio.run(CompanyResearchAgent(waterfall=waterfall, cache=Cache())._aexecute({
        "org_id": ORG,
        "config": {"salesOnly": True},
        "deduplicated_companies": [company],
    }))

    assert len(waterfall.calls) == 1
    assert waterfall.calls[0].get("company_fit_only", False) is False
    assert waterfall.calls[0].get("contact_only", False) is False
    assert result["stage_results"]["research"]["company_fit_only"] is False


def test_company_fit_crawl_excludes_contact_and_team_pages():
    requested = []

    async def fetch(url, **_kwargs):
        requested.append(url)
        links = []
        if url.endswith("/"):
            links = [
                "https://fit.example.test/contact",
                "https://fit.example.test/team",
                "https://fit.example.test/about",
            ]
        return ScrapedPage(
            url=url,
            final_url=url,
            status_code=200,
            text="Observed company facts from public page.",
            links=links,
        )

    asyncio.run(crawl_site(
        "https://fit.example.test",
        fetch=fetch,
        limits=CrawlLimits(max_pages=5, max_depth=1, max_seconds=5, max_retries=0, concurrency=1),
        excluded_paths=("/contact", "/team", "/leadership", "/management", "/director", "/people", "/staff"),
    ))

    assert requested == ["https://fit.example.test/", "https://fit.example.test/about"]


def test_company_only_website_pass_does_not_store_contact_extraction(monkeypatch):
    class Cache:
        def get(self, *_args):
            return None

        def set(self, *_args):
            pass

    page = ScrapedPage(
        url="https://fit.example.test/",
        final_url="https://fit.example.test/",
        status_code=200,
        text="Company homepage with info@fit.example.test and public company facts.",
        emails=["info@fit.example.test"],
        phones=["+92 21 5550000"],
        claims=[
            {"field": "organization_name", "value": "Fit Company", "source_url": "https://fit.example.test/", "passage": "Fit Company", "fetched_at": "2026-12-10T00:00:00+00:00", "method": "visible_text"},
            {"field": "email", "value": "info@fit.example.test", "source_url": "https://fit.example.test/", "passage": "info@fit.example.test", "fetched_at": "2026-12-10T00:00:00+00:00", "method": "visible_text"},
            {"field": "phone", "value": "+92 21 5550000", "source_url": "https://fit.example.test/", "passage": "+92 21 5550000", "fetched_at": "2026-12-10T00:00:00+00:00", "method": "visible_text"},
        ],
    )

    async def fake_crawl(_website, **kwargs):
        assert kwargs["excluded_paths"]
        return CrawlResult(pages=[page])

    monkeypatch.setattr("sources.layer_g_website.crawl_site", fake_crawl)
    company = RawCompany(
        name="Fit Company",
        domain="fit.example.test",
        website="https://fit.example.test",
        source_url="https://fit.example.test",
        raw_data={"org_id": ORG},
    )
    enriched = asyncio.run(WebsiteAnalyzerSource(cache=Cache()).enrich(
        EnrichedCompany(**company.model_dump()),
        contact_extraction=False,
    ))[0]

    assert enriched.main_email is None
    assert enriched.main_phone is None
    assert "website_emails" not in enriched.raw_data
    assert "website_text_sample" not in enriched.raw_data
    assert all(claim["field"] not in {"company.email", "company.phone"} for claim in enriched.raw_data["evidence_claims"])

