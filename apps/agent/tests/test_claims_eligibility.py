"""Synthetic offline fixtures for Phase 2 evidence and deterministic qualification."""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

NOW = datetime(2026, 12, 8, 8, tzinfo=timezone.utc)
ORG = "tenant-one"
COMPANY = "example.test"


def _claim(field, value, *, subject_id=COMPANY, subject_type="COMPANY", basis="OBSERVED",
           org_id=ORG, company_id=COMPANY, text=None, excerpt=None, source_url=None,
           observed_at=None, retrieved_at=NOW, **proposal_overrides):
    from tools.claims import ClaimProposal, SourceDocument, validate_claim

    quoted = str(value) if excerpt is None else excerpt
    document = SourceDocument.from_text(
        org_id=org_id, company_id=company_id,
        url=source_url or "https://example.test/about",
        text=str(value) if text is None else text,
        retrieved_at=retrieved_at, observed_at=observed_at,
    )
    proposal = ClaimProposal(
        org_id=org_id, company_id=company_id, subject_id=subject_id,
        subject_type=subject_type, field=field, value=value,
        source_document_id=document.id, excerpt=quoted, basis=basis,
        **proposal_overrides,
    )
    return validate_claim(proposal, document, company_domain=COMPANY, now=NOW)


def _policy(**overrides):
    from tools.eligibility import IcpPolicy

    values = dict(id="pilot", version=1, confirmed=True, cities=["Karachi"],
                  industries=["Textile"], target_services=["WMS"],
                  operational_terms=["distribution network"], named_person_required=False)
    return IcpPolicy(**{**values, **overrides})


def _facts():
    return [
        _claim("company.entity_type", "operating_business"),
        _claim("company.city", "Karachi"),
        _claim("company.industry", "Textile"),
        _claim("company.operation", "distribution network"),
        _claim("company.email", "info@example.test"),
    ]


def _decide(claims=None, policy=None, **overrides):
    from tools.eligibility import evaluate_eligibility

    return evaluate_eligibility(
        org_id=ORG, company_id=COMPANY, claims=_facts() if claims is None else claims,
        policy=_policy() if policy is None else policy,
        now=NOW, **{"exclusion_checked": True, **overrides},
    )


def test_claim_retains_source_hash_quote_and_distinct_dates():
    claim = _claim("company.city", "Karachi")
    assert claim.status == "VERIFIED"
    assert claim.source_url == "https://example.test/about"
    assert claim.excerpt == "Karachi"
    assert claim.retrieved_at == NOW
    assert claim.observed_at is None
    assert claim.valid_until == NOW + timedelta(days=180)
    assert claim.source_content_hash


@pytest.mark.parametrize("text, excerpt, value", [
    ("We operate in Lahore", "Karachi", "Karachi"),
    ("We operate in Lahore", "We operate in Lahore", "Karachi"),
    ("Karachi", "", "Karachi"),
    ("Not Karachi", "Not Karachi", "Karachi"),
])
def test_unsupported_or_negated_quote_cannot_verify(text, excerpt, value):
    assert _claim("company.city", value, text=text, excerpt=excerpt).status == "UNVERIFIED"


@pytest.mark.parametrize("basis", ["MODEL_INFERENCE", "PREDICTED", "USER_ENTERED", "PROVIDER_REPORTED"])
def test_non_observed_values_cannot_become_verified_by_matching_a_web_quote(basis):
    assert _claim("company.city", "Karachi", basis=basis).status == "UNVERIFIED"


@pytest.mark.parametrize("url", [
    "https://example.test.attacker.test/about", "https://other.test/about", "file:///Karachi",
])
def test_wrong_entity_or_non_web_source_cannot_verify(url):
    assert _claim("company.city", "Karachi", source_url=url).status == "UNVERIFIED"


def test_source_identifiers_are_checked_against_the_document():
    from tools.claims import ClaimProposal, SourceDocument, validate_claim

    document = SourceDocument.from_text(org_id=ORG, company_id=COMPANY,
        url="https://example.test/about", text="Karachi", retrieved_at=NOW)
    for override in ({"org_id": "other-tenant"}, {"company_id": "other-company"},
                     {"source_document_id": "other-document"}):
        values = dict(org_id=ORG, company_id=COMPANY, subject_id=COMPANY, subject_type="COMPANY",
                      field="company.city", value="Karachi", excerpt="Karachi",
                      source_document_id=document.id)
        proposal = ClaimProposal(**{**values, **override})
        assert validate_claim(proposal, document, company_domain=COMPANY, now=NOW).status == "UNVERIFIED"


@pytest.mark.parametrize("field", ["person.role", "signal.expansion"])
def test_role_and_buying_signal_require_a_source_date(field):
    kwargs = dict(subject_type="PERSON", subject_id="person-one") if field.startswith("person.") else {}
    assert _claim(field, "Operations Manager", **kwargs).status == "UNVERIFIED"
    assert _claim(field, "Operations Manager", observed_at=NOW - timedelta(days=2), **kwargs).status == "VERIFIED"


def test_fetching_an_old_role_today_does_not_refresh_its_fact_date():
    claim = _claim("person.role", "Operations Manager", subject_type="PERSON", subject_id="person-one",
                   observed_at=NOW - timedelta(days=91))
    assert claim.status == "STALE"
    assert claim.retrieved_at == NOW


def test_future_source_date_and_naive_time_cannot_verify():
    assert _claim("company.city", "Karachi", observed_at=NOW + timedelta(days=1)).status == "UNVERIFIED"
    with pytest.raises(ValidationError):
        _claim("company.city", "Karachi", retrieved_at=NOW.replace(tzinfo=None))


def test_claim_id_changes_with_tenant_and_subject():
    first = _claim("company.city", "Karachi")
    assert first.id != _claim("company.city", "Karachi", org_id="other-tenant").id
    assert first.id != _claim("company.city", "Karachi", company_id="other-company", subject_id="other-company").id


def test_unknown_field_is_not_promoted_to_verified():
    assert _claim("company.buy_now", "yes").status == "UNVERIFIED"


def test_complete_supported_company_route_is_accepted_with_claim_ids():
    result = _decide()
    assert result.outcome == "ACCEPTED"
    assert all(rule.result == "PASS" for rule in result.rules)
    assert all(rule.claim_ids for rule in result.rules if rule.rule_id in {"E1", "E3", "E4", "E6", "E7"})
    assert result.icp_version == 1
    assert result.expires_at == NOW + timedelta(days=90)


@pytest.mark.parametrize("missing_field", ["company.entity_type", "company.city", "company.industry",
                                             "company.operation", "company.email"])
def test_missing_required_evidence_stays_pending(missing_field):
    assert _decide([c for c in _facts() if c.field != missing_field]).outcome == "NEEDS_EVIDENCE"


@pytest.mark.parametrize("field, value", [("company.city", "Lahore"), ("company.industry", "Software"),
                                          ("company.entity_type", "directory")])
def test_observed_mandatory_mismatch_rejects_even_with_other_unknowns(field, value):
    claims = [c for c in _facts() if c.field not in {field, "company.email"}]
    claims.append(_claim(field, value))
    assert _decide(claims).outcome == "REJECTED"


def test_target_filters_and_a_high_score_cannot_substitute_for_facts():
    assert _decide([]).outcome == "NEEDS_EVIDENCE"
    assert _decide(policy=_policy(confirmed=False)).outcome == "NEEDS_EVIDENCE"


def test_exclusion_must_be_checked_and_a_suppressed_company_is_rejected():
    assert _decide(exclusion_checked=False).outcome == "NEEDS_EVIDENCE"
    assert _decide(excluded=True).outcome == "REJECTED"


def test_conflicting_current_claims_are_held_for_evidence():
    result = _decide([*_facts(), _claim("company.city", "Lahore")])
    assert result.outcome == "NEEDS_EVIDENCE"
    assert any("conflict" in rule.reason.lower() for rule in result.rules)


def test_stale_claims_are_rechecked_at_decision_time():
    claims = [c for c in _facts() if c.field != "company.email"]
    claims.append(_claim("company.email", "info@example.test", retrieved_at=NOW - timedelta(days=90)))
    assert _decide(claims).outcome == "NEEDS_EVIDENCE"


def test_foreign_tenant_and_foreign_company_claims_cannot_qualify():
    for kwargs in ({"org_id": "other-tenant"}, {"company_id": "other-company", "subject_id": "other-company"}):
        claims = [c for c in _facts() if c.field != "company.city"]
        claims.append(_claim("company.city", "Karachi", **kwargs))
        assert _decide(claims).outcome == "NEEDS_EVIDENCE"


def test_named_contact_needs_current_role_and_its_own_contact_route():
    policy = _policy(named_person_required=True, target_roles=["Operations Manager"])
    role = _claim("person.role", "Operations Manager", subject_type="PERSON", subject_id="person-one", observed_at=NOW)
    assert _decide([*_facts(), role], policy).outcome == "NEEDS_EVIDENCE"
    phone = _claim("person.phone", "+922100000000", subject_type="PERSON", subject_id="person-two")
    assert _decide([*_facts(), role, phone], policy).outcome == "NEEDS_EVIDENCE"
    phone = _claim("person.phone", "+922100000000", subject_type="PERSON", subject_id="person-one")
    assert _decide([*_facts(), role, phone], policy).outcome == "ACCEPTED"


def test_person_email_listing_without_mailbox_check_is_not_a_verified_route():
    policy = _policy(named_person_required=True, target_roles=["Operations Manager"])
    person = dict(subject_type="PERSON", subject_id="person-one")
    role = _claim("person.role", "Operations Manager", observed_at=NOW, **person)
    email = _claim("person.email", "person@example.test", **person)
    assert _decide([*_facts(), role, email], policy).outcome == "NEEDS_EVIDENCE"


def test_size_requirement_needs_observed_number_not_a_requested_range():
    policy = _policy(min_employees=20, max_employees=500)
    assert _decide(policy=policy).outcome == "NEEDS_EVIDENCE"
    assert _decide([*_facts(), _claim("company.employees", "50")], policy).outcome == "ACCEPTED"
    assert _decide([*_facts(), _claim("company.employees", "5")], policy).outcome == "REJECTED"


def test_company_route_policy_cannot_default_to_accepted():
    assert _decide(policy=_policy(named_person_required=None)).outcome == "NEEDS_EVIDENCE"


def test_unapproved_or_empty_service_fit_policy_cannot_accept():
    assert _decide(policy=_policy(target_services=[])).outcome == "NEEDS_EVIDENCE"
    assert _decide(policy=_policy(operational_terms=[])).outcome == "NEEDS_EVIDENCE"


def test_eligibility_is_serializable_and_does_not_mutate_inputs():
    claims = _facts()
    before = [c.model_dump() for c in claims]
    result = _decide(claims)
    assert result.model_dump(mode="json")["outcome"] == "ACCEPTED"
    assert [c.model_dump() for c in claims] == before



def test_page_proposals_are_validated_against_real_text_without_retaining_raw_page():
    from types import SimpleNamespace
    from tools.claims import build_page_evidence

    page = SimpleNamespace(url="https://example.test/about", final_url="https://example.test/about",
        text="Our office is in Karachi. Email info@example.test.", claims=[
            {"field": "email", "value": "info@example.test", "source_url": "https://example.test/about",
             "passage": "Email info@example.test.", "fetched_at": NOW.isoformat(), "method": "visible_text"},
            {"field": "organization_name", "value": "Imagined Ltd", "source_url": "https://example.test/about",
             "passage": "Imagined Ltd", "fetched_at": NOW.isoformat(), "method": "visible_text"},
        ])
    bundle = build_page_evidence([page], org_id=ORG, company_id=COMPANY, company_domain=COMPANY, now=NOW)
    assert [c["status"] for c in bundle["claims"]] == ["VERIFIED", "UNVERIFIED"]
    assert bundle["claims"][0]["observed_at"] is None
    assert "text" not in bundle["sources"][0]
    assert bundle["sources"][0]["content_hash"]


def test_page_evidence_reports_bad_dates_instead_of_inventing_them():
    from types import SimpleNamespace
    from tools.claims import build_page_evidence

    page = SimpleNamespace(url="https://example.test/", final_url="https://example.test/", text="Karachi",
        claims=[{"field": "address", "value": "Karachi", "source_url": "https://example.test/",
                 "passage": "Karachi", "fetched_at": "not-a-date", "method": "visible_text"}])
    bundle = build_page_evidence([page], org_id=ORG, company_id=COMPANY, company_domain=COMPANY, now=NOW)
    assert bundle["claims"] == []
    assert bundle["issues"]


def test_website_source_returns_tenant_scoped_validated_claims_from_the_crawl(monkeypatch):
    from models.company import EnrichedCompany
    from sources import layer_g_website
    from tools.crawler import CrawlResult
    from tools.scraper import parse_html_content

    class MemoryCache:
        def __init__(self):
            self.values = {}
        def get(self, namespace, key):
            return self.values.get((namespace, key))
        def set(self, namespace, key, value):
            self.values[(namespace, key)] = value

    page = parse_html_content("https://example.test/", "<p>Contact info@example.test for information.</p>")
    async def fake_crawl(*args, **kwargs):
        return CrawlResult(pages=[page])
    monkeypatch.setattr(layer_g_website, "crawl_site", fake_crawl)
    cache = MemoryCache()
    source = layer_g_website.WebsiteAnalyzerSource(cache=cache)
    for org in (ORG, "tenant-two", ORG):
        company = EnrichedCompany(name="Example", domain=COMPANY, website="https://example.test/", source_url="https://example.test/", raw_data={"org_id": org})
        enriched, _ = asyncio.run(source.enrich(company))
        assert enriched.raw_data["evidence_claims"]
        assert {claim["org_id"] for claim in enriched.raw_data["evidence_claims"]} == {org}
        assert enriched.raw_data["evidence_claims"][0]["value"] == "info@example.test"


def test_scorer_records_shadow_decision_without_changing_legacy_ranking():
    from agents.a8_scorer import LeadScoringAgent

    company = {"name": "Example", "domain": COMPANY, "website": "https://example.test/",
        "_company_key": COMPANY, "city": "Karachi", "industry": "Textile", "has_website": True,
        "raw_data": {"evidence_claims": [c.model_dump(mode="json") for c in _facts()]}}
    result = asyncio.run(LeadScoringAgent().arun({"org_id": ORG, "enriched_companies": [company],
        "opportunities_by_company": {COMPANY: [{"service": "WMS", "confidence": 0.95, "need_status": "CONFIRMED"}]},
        "decision_makers_by_company": {COMPANY: [{"full_name": "Synthetic Person", "business_email": "person@example.test", "email_status": "VERIFIED"}]},
        "evidences_by_company": {COMPANY: [{"source_reliability": 0.95}, {"source_reliability": 0.95}]}}))
    lead = result["scored_leads"][0]
    assert lead["status"] == "QUALIFIED"
    assert lead["lead_score"] >= 60
    shadow = lead["metadata"]["evidenceShadow"]
    assert shadow["mode"] == "SHADOW"
    assert shadow["decision"]["outcome"] == "NEEDS_EVIDENCE"
    assert any(rule["rule_id"] == "E0" and rule["result"] == "UNKNOWN" for rule in shadow["decision"]["rules"])


def test_shadow_payload_rejects_unvalidated_or_foreign_claims_without_crashing():
    from tools.evidence_shadow import build_shadow_decision

    company = {"domain": COMPANY, "_company_key": COMPANY, "raw_data": {"evidence_claims": [
        {"field": "company.city", "value": "Karachi"},
        _claim("company.city", "Karachi", org_id="other-tenant").model_dump(mode="json"),
    ]}}
    payload = build_shadow_decision(company, org_id=ORG, now=NOW)
    assert payload["decision"]["outcome"] == "NEEDS_EVIDENCE"
    assert payload["claims"] == []
    assert len(payload["issues"]) == 2


def test_shadow_audit_is_saved_in_existing_json_without_losing_score_fields(monkeypatch):
    import json
    from contextlib import contextmanager
    from tools.db import DatabaseClient

    captured = []
    class Cursor:
        def __enter__(self): return self
        def __exit__(self, *args): return False
        def execute(self, sql, params=()): captured.append((sql, params))
        def fetchone(self): return None
    class Connection:
        def cursor(self): return Cursor()
    @contextmanager
    def connection(self): yield Connection()
    monkeypatch.setattr(DatabaseClient, "connection", connection)
    payload = {"mode": "SHADOW", "decision": {"outcome": "NEEDS_EVIDENCE"}}
    lead = {"scoring_breakdown": {"totalScore": 71.0}, "metadata": {"evidenceShadow": payload}}
    DatabaseClient().persist_lead_bundle("00000000-0000-0000-0000-000000000001", None,
        "00000000-0000-0000-0000-000000000002", lead, {}, [], [])
    params = next(params for sql, params in captured if sql.startswith('INSERT INTO "Lead"'))
    stored = json.loads(params[10])
    assert stored["totalScore"] == 71.0
    assert stored["_evidenceShadow"] == payload
    assert lead["scoring_breakdown"] == {"totalScore": 71.0}


def test_campaign_contact_research_outcome_is_saved_in_lead_scoring_breakdown(monkeypatch):
    import json
    from contextlib import contextmanager
    from tools.db import DatabaseClient

    captured = []
    class Cursor:
        def __enter__(self): return self
        def __exit__(self, *args): return False
        def execute(self, sql, params=()): captured.append((sql, params))
        def fetchone(self): return None
    class Connection:
        def cursor(self): return Cursor()
    @contextmanager
    def connection(self): yield Connection()
    monkeypatch.setattr(DatabaseClient, "connection", connection)
    outcome = {"status": "NO_PUBLIC_CONTACT", "reason": "nothing_public_found"}
    DatabaseClient().persist_lead_bundle(
        "00000000-0000-0000-0000-000000000001", None,
        "00000000-0000-0000-0000-000000000002",
        {"scoring_breakdown": {"totalScore": 52}, "contact_research": outcome}, {}, [], [],
    )
    params = next(params for sql, params in captured if sql.startswith('INSERT INTO "Lead"'))
    stored = json.loads(params[10])
    assert stored["_contactResearch"] == outcome
    assert stored["totalScore"] == 52



def test_page_evidence_does_not_attribute_a_quote_from_another_page():
    from types import SimpleNamespace
    from tools.claims import build_page_evidence

    page = SimpleNamespace(url="https://example.test/about", final_url="https://example.test/about",
        text="info@example.test", claims=[{"field": "email", "value": "info@example.test",
        "source_url": "https://other.test/", "passage": "info@example.test",
        "fetched_at": NOW.isoformat(), "method": "visible_text"}])
    result = build_page_evidence([page], org_id=ORG, company_id=COMPANY, company_domain=COMPANY, now=NOW)
    assert result["claims"] == []
    assert result["issues"]


def test_page_evidence_does_not_verify_metadata_or_invent_a_fetch_date():
    from types import SimpleNamespace
    from tools.claims import build_page_evidence

    page = SimpleNamespace(url="https://example.test/", final_url="https://example.test/", text="Welcome", claims=[
        {"field": "email", "value": "info@example.test", "source_url": "https://example.test/",
         "passage": "info@example.test", "fetched_at": NOW.isoformat(), "method": "json_ld"},
        {"field": "email", "value": "info@example.test", "source_url": "https://example.test/",
         "passage": "info@example.test", "method": "visible_text"},
    ])
    result = build_page_evidence([page], org_id=ORG, company_id=COMPANY, company_domain=COMPANY, now=NOW)
    assert [c["status"] for c in result["claims"]] == ["UNVERIFIED"]
    assert result["claims"][0]["observed_at"] is None
    assert len(result["issues"]) == 1


def test_website_cached_claims_keep_their_company_identity_and_original_timestamp(monkeypatch):
    from models.company import EnrichedCompany
    from sources import layer_g_website
    from tools.crawler import CrawlResult
    from tools.scraper import parse_html_content

    class MemoryCache:
        def __init__(self): self.values = {}
        def get(self, namespace, key): return self.values.get((namespace, key))
        def set(self, namespace, key, value): self.values[(namespace, key)] = value

    calls = []
    page = parse_html_content("https://example.test/", "<p>Contact info@example.test.</p>")
    for proposal in page.claims:
        proposal["fetched_at"] = NOW.isoformat()
    async def fake_crawl(*args, **kwargs):
        calls.append(1)
        return CrawlResult(pages=[page])
    monkeypatch.setattr(layer_g_website, "crawl_site", fake_crawl)
    source = layer_g_website.WebsiteAnalyzerSource(cache=MemoryCache())
    results = []
    for company_id in ("company-one", "company-two", "company-one"):
        company = EnrichedCompany(id=company_id, name="Example", domain=COMPANY,
            source_url="https://example.test/", raw_data={"org_id": ORG})
        enriched, _ = asyncio.run(source.enrich(company))
        claims = enriched.raw_data["evidence_claims"]
        assert {c["company_id"] for c in claims} == {company_id}
        results.append(claims)
    assert results[0] == results[2]
    assert results[0][0]["retrieved_at"] == "2026-12-08T08:00:00Z"
    assert len(calls) == 2


def test_shadow_audit_drops_raw_source_text_and_foreign_source_metadata():
    from tools.evidence_shadow import build_shadow_decision

    company = {"_company_key": COMPANY, "raw_data": {"evidence_sources": [
        {"org_id": ORG, "company_id": COMPANY, "id": "local-source", "text": "RAW PAGE MUST NOT BE SAVED"},
        {"org_id": "other-tenant", "company_id": COMPANY, "id": "foreign-source"},
    ]}}
    result = build_shadow_decision(company, org_id=ORG, now=NOW)
    assert [source["id"] for source in result["sources"]] == ["local-source"]
    assert "text" not in result["sources"][0]
    assert result["decision"]["outcome"] == "NEEDS_EVIDENCE"


@pytest.mark.parametrize("raw", [{"evidence_sources": 42}, {"evidence_claims": 42},
                                  {"evidence_issues": 42}, "malformed"])
def test_shadow_reports_malformed_bundles_without_blocking_legacy_scoring(raw):
    from tools.evidence_shadow import build_shadow_decision

    result = build_shadow_decision({"_company_key": COMPANY, "raw_data": raw}, org_id=ORG, now=NOW)
    assert result["decision"]["outcome"] == "NEEDS_EVIDENCE"
    assert result["issues"]


def test_shadow_keeps_unverified_and_stale_claims_for_audit_without_using_them():
    from tools.evidence_shadow import build_shadow_decision

    claims = [_claim("company.city", "Karachi", text="Lahore"),
              _claim("company.email", "info@example.test", retrieved_at=NOW - timedelta(days=91))]
    company = {"_company_key": COMPANY, "raw_data": {
        "evidence_claims": [c.model_dump(mode="json") for c in claims]}}
    result = build_shadow_decision(company, org_id=ORG, now=NOW)
    assert [c["status"] for c in result["claims"]] == ["UNVERIFIED", "STALE"]
    assert not any(rule["claim_ids"] for rule in result["decision"]["rules"])
    assert result["decision"]["outcome"] == "NEEDS_EVIDENCE"


def test_confirmed_versioned_policy_flows_into_shadow_decision():
    from tools.evidence_shadow import build_shadow_decision

    company = {"_company_key": COMPANY, "raw_data": {
        "evidence_claims": [claim.model_dump(mode="json") for claim in _facts()]}}
    decision = build_shadow_decision(company, org_id=ORG,
        policy=_policy(id="pilot", version=3), now=NOW)["decision"]
    assert decision["icp_id"] == "pilot"
    assert decision["icp_version"] == 3
    assert next(rule for rule in decision["rules"] if rule["rule_id"] == "E0")["result"] == "PASS"
    assert decision["outcome"] == "NEEDS_EVIDENCE"


def test_shadow_default_policy_remains_unconfirmed():
    from tools.evidence_shadow import build_shadow_decision

    company = {"_company_key": COMPANY, "raw_data": {
        "evidence_claims": [claim.model_dump(mode="json") for claim in _facts()]}}
    decision = build_shadow_decision(company, org_id=ORG, now=NOW)["decision"]
    assert decision["icp_id"] == "UNCONFIRMED"
    assert decision["icp_version"] == 1
    assert next(rule for rule in decision["rules"] if rule["rule_id"] == "E0")["result"] == "UNKNOWN"
    assert decision["outcome"] == "NEEDS_EVIDENCE"


def test_scorer_passes_state_icp_policy_without_changing_legacy_ranking():
    from agents.a8_scorer import LeadScoringAgent

    company = {"name": "Example", "domain": COMPANY, "website": "https://example.test/",
        "_company_key": COMPANY, "city": "Karachi", "industry": "Textile", "has_website": True,
        "raw_data": {"evidence_claims": [claim.model_dump(mode="json") for claim in _facts()]}}
    result = asyncio.run(LeadScoringAgent().arun({"org_id": ORG, "icp_policy": _policy(
        id="pilot", version=3).model_dump(mode="json"), "enriched_companies": [company],
        "opportunities_by_company": {COMPANY: [{"service": "WMS", "confidence": 0.95,
                                                "need_status": "CONFIRMED"}]},
        "decision_makers_by_company": {COMPANY: [{"full_name": "Synthetic Person",
                                                  "business_email": "person@example.test",
                                                  "email_status": "VERIFIED"}]},
        "evidences_by_company": {COMPANY: [{"source_reliability": 0.95},
                                            {"source_reliability": 0.95}]}}))
    lead = result["scored_leads"][0]
    decision = lead["metadata"]["evidenceShadow"]["decision"]
    assert decision["icp_id"] == "pilot"
    assert decision["icp_version"] == 3
    assert lead["status"] == "QUALIFIED"
    assert lead["lead_score"] >= 60


def test_scorer_ignores_malformed_state_icp_policy_without_changing_legacy_ranking():
    from agents.a8_scorer import LeadScoringAgent

    company = {"name": "Example", "domain": COMPANY, "website": "https://example.test/",
        "_company_key": COMPANY, "city": "Karachi", "industry": "Textile", "has_website": True,
        "raw_data": {"evidence_claims": [claim.model_dump(mode="json") for claim in _facts()]}}
    result = asyncio.run(LeadScoringAgent().arun({"org_id": ORG, "icp_policy": {"version": 0},
        "enriched_companies": [company],
        "opportunities_by_company": {COMPANY: [{"service": "WMS", "confidence": 0.95,
                                                "need_status": "CONFIRMED"}]},
        "decision_makers_by_company": {COMPANY: [{"full_name": "Synthetic Person",
                                                  "business_email": "person@example.test",
                                                  "email_status": "VERIFIED"}]},
        "evidences_by_company": {COMPANY: [{"source_reliability": 0.95},
                                            {"source_reliability": 0.95}]}}))
    lead = result["scored_leads"][0]
    decision = lead["metadata"]["evidenceShadow"]["decision"]
    assert decision["icp_id"] == "UNCONFIRMED"
    assert next(rule for rule in decision["rules"] if rule["rule_id"] == "E0")["result"] == "UNKNOWN"
    assert lead["status"] == "QUALIFIED"
    assert lead["lead_score"] >= 60


def test_persistence_writes_validated_sources_and_claims_without_raw_page_text(monkeypatch):
    from contextlib import contextmanager
    from tools.db import DatabaseClient

    org_id = "00000000-0000-0000-0000-000000000001"
    company_id = "00000000-0000-0000-0000-000000000002"
    claim = _claim("company.email", "info@example.test").model_copy(
        update={"org_id": org_id, "company_id": company_id, "subject_id": company_id}
    )
    source = {
        "id": claim.source_document_id,
        "org_id": org_id,
        "company_id": company_id,
        "url": claim.source_url,
        "content_hash": claim.source_content_hash,
        "retrieved_at": claim.retrieved_at.isoformat(),
        "observed_at": None,
        "text": "RAW PAGE MUST NOT BE PERSISTED",
    }
    raw_claim = claim.model_dump(mode="json")
    statements: list[tuple[str, tuple]] = []

    class Cursor:
        def __enter__(self): return self
        def __exit__(self, *args): return False
        def execute(self, sql, params=()): statements.append((sql, params))
        def fetchone(self):
            if 'INSERT INTO "SourceDocument"' in statements[-1][0]:
                return {"id": "existing-document-id"}
            return None

    class Connection:
        def cursor(self): return Cursor()

    @contextmanager
    def connection(self):
        yield Connection()

    monkeypatch.setattr(DatabaseClient, "connection", connection)
    DatabaseClient().upsert_company(org_id, {
        "id": company_id, "name": "Example", "domain": "example.test",
        "source_url": "https://example.test/",
        "raw_data": {"evidence_sources": [source], "evidence_claims": [raw_claim]},
    })

    source_rows = [(sql, params) for sql, params in statements if 'INSERT INTO "SourceDocument"' in sql]
    claim_rows = [(sql, params) for sql, params in statements if 'INSERT INTO "Claim"' in sql]
    assert len(source_rows) == 1
    assert len(claim_rows) == 1
    assert all("RAW PAGE" not in str(params) for _, params in source_rows + claim_rows)
    assert source_rows[0][1][1] == org_id
    assert source_rows[0][1][2] == company_id
    assert claim_rows[0][1][1] == org_id
    assert claim_rows[0][1][2] == company_id
    assert claim_rows[0][1][7] == "existing-document-id"


def test_person_field_evidence_creates_source_backed_claims():
    from tools.claims import build_person_evidence

    evidence = build_person_evidence(
        org_id=ORG,
        company_id=COMPANY,
        person_id="person-1",
        company_domain=COMPANY,
        field_evidence={
            "person.role": {"value": "Chief Executive Officer", "source_url": "https://example.test/team",
                            "excerpt": "Amina Shah — Chief Executive Officer — amina@example.test",
                            "observed_at": NOW.isoformat()},
            "person.email": {"value": "amina@example.test", "source_url": "https://example.test/team",
                             "excerpt": "Amina Shah — Chief Executive Officer — amina@example.test",
                             "observed_at": NOW.isoformat()},
        },
        now=NOW,
    )

    assert {claim["field"] for claim in evidence["claims"]} == {"person.role", "person.email"}
    assert all(claim["subject_id"] == "person-1" and claim["subject_type"] == "PERSON" for claim in evidence["claims"])
    assert all(claim["status"] == "VERIFIED" and claim["source_url"] == "https://example.test/team" for claim in evidence["claims"])


def test_persistence_skips_foreign_and_incomplete_claim_records(monkeypatch):
    from contextlib import contextmanager
    from tools.db import DatabaseClient

    org_id = "00000000-0000-0000-0000-000000000001"
    company_id = "00000000-0000-0000-0000-000000000002"
    statements: list[tuple[str, tuple]] = []

    class Cursor:
        def __enter__(self): return self
        def __exit__(self, *args): return False
        def execute(self, sql, params=()): statements.append((sql, params))
        def fetchone(self): return None

    class Connection:
        def cursor(self): return Cursor()

    @contextmanager
    def connection(self):
        yield Connection()

    monkeypatch.setattr(DatabaseClient, "connection", connection)
    DatabaseClient().upsert_company(org_id, {
        "id": company_id, "name": "Example", "domain": "example.test",
        "raw_data": {
            "evidence_sources": [{"id": "foreign", "org_id": "other-tenant",
                                  "url": "https://example.test/", "content_hash": "hash",
                                  "retrieved_at": NOW.isoformat()}],
            "evidence_claims": [{"id": "incomplete", "org_id": org_id}],
        },
    })
    assert not any('INSERT INTO "SourceDocument"' in sql for sql, _ in statements)
    assert not any('INSERT INTO "Claim"' in sql for sql, _ in statements)


def test_appended_confirmed_versioned_policy_flows_into_shadow_decision():
    from tools.evidence_shadow import build_shadow_decision

    company = {"domain": COMPANY, "_company_key": COMPANY,
        "raw_data": {"evidence_claims": [c.model_dump(mode="json") for c in _facts()]}}
    payload = build_shadow_decision(company, org_id=ORG, policy=_policy(id="pilot", version=3), now=NOW)
    decision = payload["decision"]
    assert decision["icp_id"] == "pilot"
    assert decision["icp_version"] == 3
    assert next(rule for rule in decision["rules"] if rule["rule_id"] == "E0")["result"] == "PASS"
    assert decision["outcome"] == "NEEDS_EVIDENCE"


def test_shadow_decision_default_policy_path_is_unchanged():
    from tools.evidence_shadow import build_shadow_decision

    company = {"domain": COMPANY, "_company_key": COMPANY,
        "raw_data": {"evidence_claims": [c.model_dump(mode="json") for c in _facts()]}}
    payload = build_shadow_decision(company, org_id=ORG, now=NOW)
    decision = payload["decision"]
    assert decision["icp_id"] == "UNCONFIRMED"
    assert decision["icp_version"] == 1
    assert next(rule for rule in decision["rules"] if rule["rule_id"] == "E0")["result"] == "UNKNOWN"
    assert decision["outcome"] == "NEEDS_EVIDENCE"


def test_scorer_reads_versioned_icp_policy_without_changing_legacy_ranking():
    from agents.a8_scorer import LeadScoringAgent

    company = {"name": "Example", "domain": COMPANY, "website": "https://example.test/",
        "_company_key": COMPANY, "city": "Karachi", "industry": "Textile", "has_website": True,
        "raw_data": {"evidence_claims": [c.model_dump(mode="json") for c in _facts()]}}
    result = asyncio.run(LeadScoringAgent().arun({"org_id": ORG, "enriched_companies": [company],
        "icp_policy": _policy(id="pilot", version=3).model_dump(mode="json"),
        "opportunities_by_company": {COMPANY: [{"service": "WMS", "confidence": 0.95, "need_status": "CONFIRMED"}]},
        "decision_makers_by_company": {COMPANY: [{"full_name": "Synthetic Person", "business_email": "person@example.test", "email_status": "VERIFIED"}]},
        "evidences_by_company": {COMPANY: [{"source_reliability": 0.95}, {"source_reliability": 0.95}]}}))
    lead = result["scored_leads"][0]
    assert lead["status"] == "QUALIFIED"
    assert lead["lead_score"] >= 60
    decision = lead["metadata"]["evidenceShadow"]["decision"]
    assert decision["icp_id"] == "pilot"
    assert decision["icp_version"] == 3


def test_scorer_ignores_malformed_icp_policy_without_changing_legacy_ranking():
    from agents.a8_scorer import LeadScoringAgent

    company = {"name": "Example", "domain": COMPANY, "website": "https://example.test/",
        "_company_key": COMPANY, "city": "Karachi", "industry": "Textile", "has_website": True,
        "raw_data": {"evidence_claims": [c.model_dump(mode="json") for c in _facts()]}}
    result = asyncio.run(LeadScoringAgent().arun({"org_id": ORG, "enriched_companies": [company],
        "icp_policy": {"version": 0},
        "opportunities_by_company": {COMPANY: [{"service": "WMS", "confidence": 0.95, "need_status": "CONFIRMED"}]},
        "decision_makers_by_company": {COMPANY: [{"full_name": "Synthetic Person", "business_email": "person@example.test", "email_status": "VERIFIED"}]},
        "evidences_by_company": {COMPANY: [{"source_reliability": 0.95}, {"source_reliability": 0.95}]}}))
    lead = result["scored_leads"][0]
    assert lead["status"] == "QUALIFIED"
    assert lead["lead_score"] >= 60
    decision = lead["metadata"]["evidenceShadow"]["decision"]
    assert decision["icp_id"] == "UNCONFIRMED"
    assert next(rule for rule in decision["rules"] if rule["rule_id"] == "E0")["result"] == "UNKNOWN"


def test_shadow_exclusion_match_is_rejected_from_tenant_suppression_entry():
    from tools.evidence_shadow import build_shadow_decision

    company = {"id": COMPANY, "name": "Example Co", "domain": "example.com", "raw_data": {}}
    result = build_shadow_decision(
        company,
        org_id=ORG,
        exclusion_entries=[{"entryType": "DOMAIN", "value": "example.com", "reason": "DO_NOT_CONTACT"}],
        now=NOW,
    )

    exclusion = next(rule for rule in result["decision"]["rules"] if rule["rule_id"] == "E2")
    assert exclusion["result"] == "FAIL"
    assert result["decision"]["outcome"] == "REJECTED"


def test_shadow_exclusion_nonmatch_remains_unknown_until_lists_are_complete():
    from tools.evidence_shadow import build_shadow_decision

    company = {"id": COMPANY, "name": "Example Co", "domain": "example.com", "raw_data": {}}
    result = build_shadow_decision(
        company,
        org_id=ORG,
        exclusion_entries=[{"entryType": "DOMAIN", "value": "other.example", "reason": "DO_NOT_CONTACT"}],
        now=NOW,
    )

    exclusion = next(rule for rule in result["decision"]["rules"] if rule["rule_id"] == "E2")
    assert exclusion["result"] == "UNKNOWN"
    assert result["decision"]["outcome"] == "NEEDS_EVIDENCE"


def test_shadow_exclusion_match_accepts_nullable_reason_metadata():
    from tools.evidence_shadow import build_shadow_decision

    company = {"id": COMPANY, "name": "Example Co", "domain": "example.com", "raw_data": {}}
    result = build_shadow_decision(
        company,
        org_id=ORG,
        exclusion_entries=[{"entryType": "DOMAIN", "value": "example.com", "reason": None}],
        now=NOW,
    )

    exclusion = next(rule for rule in result["decision"]["rules"] if rule["rule_id"] == "E2")
    assert exclusion["result"] == "FAIL"
    assert result["decision"]["outcome"] == "REJECTED"


def test_shadow_exclusion_exact_email_phone_and_company_matches_fail_e2():
    from tools.evidence_shadow import build_shadow_decision

    cases = [
        ({"entryType": "EMAIL", "value": "sales@example.test"}, {"mainEmail": "sales@example.test"}),
        ({"entryType": "PHONE", "value": "+1-555-0100"}, {"main_phone": "+1-555-0100"}),
        ({"entryType": "COMPANY", "value": "example co"}, {"name": "Example Co"}),
    ]
    for entry, company_fields in cases:
        company = {"id": COMPANY, "name": "Example Co", "domain": "example.com", "raw_data": {}, **company_fields}
        result = build_shadow_decision(
            company,
            org_id=ORG,
            exclusion_entries=[entry],
            now=NOW,
        )

        exclusion = next(rule for rule in result["decision"]["rules"] if rule["rule_id"] == "E2")
        assert exclusion["result"] == "FAIL"
        assert result["decision"]["outcome"] == "REJECTED"
