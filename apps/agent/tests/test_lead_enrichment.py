from __future__ import annotations

import asyncio
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from agents.a5_dm_finder import DecisionMakerFinderAgent
from agents.a6_enrichment import ContactEnrichmentAgent
from agents.a7_verification import VerificationAgent
from models.enums import EmailStatus
import main
from config import settings
from main import app
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.db import DatabaseClient
from tools.email_verify import verify_email


def test_named_fallback_manager_does_not_inherit_company_email():
    result = asyncio.run(ContactEnrichmentAgent()._aexecute({
        "companies": [{"_company_key": "fixture.test", "main_email": "ali.khan@fixture.test",
                      "raw_data": {"website_emails": ["ali.khan@fixture.test"]}}],
        "decision_makers_by_company": {"fixture.test": [{
            "full_name": "Sara Ahmed", "is_fallback_route": True,
            "source_url": "https://fixture.test/team", "business_email": None,
        }]},
    }))
    assert result["decision_makers"][0]["business_email"] is None


ORG_ID = "00000000-0000-0000-0000-000000000001"
LEAD_ID = "00000000-0000-0000-0000-000000000002"
COMPANY_ID = "00000000-0000-0000-0000-000000000003"


def test_free_only_dm_finder_uses_website_snippets_and_skips_llm_and_search():
    llm = SimpleNamespace(is_configured=True, generate=AsyncMock())
    search = SimpleNamespace(search=AsyncMock())
    agent = DecisionMakerFinderAgent(llm=llm, search_source=search)
    result = asyncio.run(agent._aexecute({
        "enriched_companies": [{
            "id": COMPANY_ID,
            "name": "Fixture Company",
            "_company_key": "fixture.test",
            "website": "https://fixture.test",
            "main_email": "contact@fixture.test",
            "source_url": "https://fixture.test/team",
            "raw_data": {
                "website_team_snippets": ["https://fixture.test/team :: Amina Shah - CEO"],
                "b2b_contacts": [{"full_name": "Provider Person", "source_url": "https://provider.test"}],
            },
        }],
        "config": {"free_only": True, "enable_active_dm_search": True},
    }))

    assert [dm["full_name"] for dm in result["decision_makers"]] == ["Amina Shah"]
    assert result["decision_makers"][0]["source_url"] == "https://fixture.test/team"
    llm.generate.assert_not_awaited()
    search.search.assert_not_awaited()


def test_free_verification_bypasses_paid_cache_and_never_calls_zerobounce(monkeypatch):
    from tools import email_verify

    cache = SimpleNamespace(
        get=pytest.fail,
        set=pytest.fail,
    )
    monkeypatch.setattr(email_verify, "_check_mx_sync", lambda _domain: (True, "mx_found"))
    result = asyncio.run(verify_email("public@fixture.test", cache=cache, allow_paid=False))

    assert result["provider"] == "dns_mx_fallback"
    assert result["status"] == EmailStatus.LIKELY_VALID.value
    assert result["status"] != EmailStatus.VERIFIED.value


def test_verification_agent_passes_paid_provider_block_to_email_verifier(monkeypatch):
    from agents import a7_verification

    verify = AsyncMock(return_value={"status": "LIKELY_VALID", "checked_at": "source timestamp"})
    monkeypatch.setattr(a7_verification, "verify_email", verify)
    result = asyncio.run(VerificationAgent()._aexecute({
        "config": {"free_only": True},
        "enriched_companies": [{"_company_key": "fixture.test", "source_reliability": 0.9, "has_website": True}],
        "decision_makers_by_company": {"fixture.test": [{
            "full_name": "Amina Shah", "business_email": "amina@fixture.test", "source_type": "LAYER_G_WEBSITE",
        }]},
    }))

    assert result["decision_makers"][0]["email_status"] == "LIKELY_VALID"
    verify.assert_awaited_once()
    assert verify.await_args.kwargs["allow_paid"] is False


class _Cursor:
    def __init__(self, rows):
        self.rows = list(rows)
        self.statements: list[tuple[str, tuple]] = []

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, statement, params=()):
        self.statements.append((statement, params))

    def fetchone(self):
        return self.rows.pop(0) if self.rows else None


class _Connection:
    def __init__(self, cursor):
        self._cursor = cursor

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def cursor(self):
        return self._cursor


def test_lead_enrichment_context_is_scoped_by_both_org_and_lead(monkeypatch):
    cursor = _Cursor([{"leadId": LEAD_ID, "orgId": ORG_ID, "companyId": COMPANY_ID, "assignedToId": "rep-1"}])

    @contextmanager
    def connection(_self):
        yield _Connection(cursor)

    monkeypatch.setattr(DatabaseClient, "connection", connection)
    context = DatabaseClient().get_lead_enrichment_context(ORG_ID, LEAD_ID)

    assert context["leadId"] == LEAD_ID
    sql, params = cursor.statements[0]
    assert 'l.id = %s::uuid AND l."orgId" = %s::uuid' in sql
    assert params == (LEAD_ID, ORG_ID)


def test_enrichment_persists_contacts_to_the_existing_lead_only(monkeypatch):
    existing_dm_id = "00000000-0000-0000-0000-000000000004"
    cursor = _Cursor([{"id": LEAD_ID}, {"id": existing_dm_id}])

    @contextmanager
    def connection(_self):
        yield _Connection(cursor)

    monkeypatch.setattr(DatabaseClient, "connection", connection)
    DatabaseClient().persist_lead_enrichment(
        ORG_ID,
        LEAD_ID,
        COMPANY_ID,
        {"main_email": "contact@fixture.test", "main_phone": None, "source_urls": ["https://fixture.test/contact"]},
        [{
            "full_name": "Amina Shah",
            "normalized_name": "amina shah",
            "business_email": "amina@fixture.test",
            "source_url": "https://fixture.test/team",
            "source_type": "LAYER_G_WEBSITE",
            "email_status": "LIKELY_VALID",
        }],
    )

    sql_text = "\n".join(statement for statement, _ in cursor.statements)
    assert 'UPDATE "Company"' in sql_text
    assert 'INSERT INTO "LeadDecisionMaker"' in sql_text
    assert 'UPDATE "Lead"' not in sql_text
    lead_link_sql, lead_link_params = cursor.statements[-1]
    assert 'WHERE EXISTS (SELECT 1 FROM "Lead" WHERE id = %s::uuid AND "orgId" = %s::uuid AND "companyId" = %s::uuid)' in lead_link_sql
    assert lead_link_params[3:] == (LEAD_ID, ORG_ID, COMPANY_ID)


def test_campaign_person_dedupes_by_normalized_name_across_source_pages(monkeypatch):
    existing_dm_id = "00000000-0000-0000-0000-000000000004"
    statements = []

    class Cursor:
        def __enter__(self): return self
        def __exit__(self, *_args): return False
        def execute(self, sql, params=()): statements.append((sql, params))
        def fetchone(self):
            sql = statements[-1][0]
            if 'SELECT id FROM "Lead"' in sql:
                return {"id": LEAD_ID}
            if 'SELECT id FROM "DecisionMaker"' in sql:
                return {"id": existing_dm_id}
            return None

    class Connection:
        def cursor(self): return Cursor()

    @contextmanager
    def connection(_self):
        yield Connection()

    monkeypatch.setattr(DatabaseClient, "connection", connection)
    DatabaseClient().persist_lead_bundle(
        org_id=ORG_ID, campaign_id=None, company_id=COMPANY_ID,
        lead={"status": "QUALIFIED", "scoring_breakdown": {}}, sales_intel={},
        decision_makers=[{
            "full_name": "Amina Shah", "normalized_name": "amina shah", "job_title": "CEO",
            "business_email": "amina@example.test", "work_phone": "+1 555 0100",
            "source_url": "https://example.test/about", "source_type": "LAYER_G_WEBSITE",
        }], evidences=[],
    )

    match_sql, match_params = next((sql, params) for sql, params in statements if 'SELECT id FROM "DecisionMaker"' in sql)
    assert 'lower(COALESCE("normalizedName", "fullName")) = lower(%s)' in match_sql
    assert match_params == (COMPANY_ID, "amina shah")
    assert any('"jobTitle" = COALESCE("jobTitle", %s)' in sql for sql, _ in statements)
    assert not any('"sourceUrl" = %s)) LIMIT 1' in sql for sql, _ in statements)


def test_person_claim_persists_evidence_without_overwriting_untracked_existing_value():
    from datetime import datetime, timezone
    from tools.db import _persist_person_evidence

    statements = []
    class Cursor:
        def execute(self, sql, params=()): statements.append((sql, params))
        def fetchone(self):
            sql = statements[-1][0]
            if 'INSERT INTO "SourceDocument"' in sql:
                return {"id": "persisted-source"}
            if 'SELECT "businessEmail" AS value' in sql:
                return {"value": "manually-entered@fixture.test"}
            return None

    observed_at = datetime.now(timezone.utc).isoformat()
    _persist_person_evidence(Cursor(), ORG_ID, COMPANY_ID,
        "00000000-0000-0000-0000-000000000004", {
            "person.email": {
                "value": "amina@fixture.test", "source_url": "https://fixture.test/team",
                "excerpt": "Amina Shah, Director, amina@fixture.test", "observed_at": observed_at,
            },
        })

    assert any('INSERT INTO "Claim"' in sql and params[5] == "person.email" for sql, params in statements)
    assert not any('UPDATE "DecisionMaker" SET "businessEmail"' in sql for sql, _ in statements)


def test_newer_person_claim_updates_existing_field_value():
    from datetime import datetime, timedelta, timezone
    from tools.db import _persist_person_evidence

    statements = []
    class Cursor:
        def execute(self, sql, params=()): statements.append((sql, params))
        def fetchone(self):
            sql = statements[-1][0]
            if 'INSERT INTO "SourceDocument"' in sql:
                return {"id": "persisted-source"}
            if 'SELECT "businessEmail" AS value' in sql:
                return {"value": "old@fixture.test", "updatedAt": datetime.now(timezone.utc) - timedelta(days=1)}
            return None

    _persist_person_evidence(Cursor(), ORG_ID, COMPANY_ID,
        "00000000-0000-0000-0000-000000000004", {
            "person.email": {
                "value": "new@fixture.test", "source_url": "https://fixture.test/team",
                "excerpt": "Amina Shah, Director, new@fixture.test", "observed_at": datetime.now(timezone.utc).isoformat(),
            },
        })

    updates = [(sql, params) for sql, params in statements if 'UPDATE "DecisionMaker" SET "businessEmail"' in sql]
    assert len(updates) == 1
    assert updates[0][1][0] == "new@fixture.test"


def test_mocked_lead_enrichment_flow_returns_status_and_persists_same_lead(monkeypatch):
    from tools import email_verify

    persisted = []
    monkeypatch.setattr(settings, "INTERNAL_AGENT_SECRET", "")
    context = {
        "leadId": LEAD_ID,
        "orgId": ORG_ID,
        "companyId": COMPANY_ID,
        "assignedToId": "rep-1",
        "name": "Fixture Company",
        "normalizedName": "fixture company",
        "domain": "fixture.test",
        "website": "https://fixture.test",
        "sourceUrls": [],
        "primarySource": "LAYER_G_WEBSITE",
    }
    monkeypatch.setattr(DatabaseClient, "get_lead_enrichment_context", lambda _self, _org, _lead: context)
    monkeypatch.setattr(DatabaseClient, "persist_lead_enrichment", lambda _self, *args: persisted.append(args))

    async def observed_website(_self, company):
        company.main_email = "contact@fixture.test"
        company.raw_data.update({
            "website_emails": ["contact@fixture.test"],
            "website_claims": [{"field": "email", "value": "contact@fixture.test", "source_url": "https://fixture.test/contact"}],
            "website_team_snippets": ["https://fixture.test/team :: Amina Shah - CEO"],
        })
        return company, []

    monkeypatch.setattr(WebsiteAnalyzerSource, "enrich", observed_website)
    monkeypatch.setattr(email_verify, "_check_mx_sync", lambda _domain: (True, "mx_found"))
    main._lead_enrichment_jobs.clear()
    main._lead_enrichment_inflight.clear()
    main._lead_enrichment_latest.clear()
    body = {"orgId": ORG_ID, "userId": "rep-1", "userRole": "SALES_REP", "freeOnly": True}
    query = f"orgId={ORG_ID}&userId=rep-1&userRole=SALES_REP"
    try:
        with TestClient(app, client=("127.0.0.1", 50000)) as client:
            started = client.post(f"/internal/leads/{LEAD_ID}/enrich", json=body).json()
            status = None
            for _ in range(40):
                status = client.get(f"/internal/leads/{LEAD_ID}/enrich/status?{query}").json()
                if status["status"] in {"COMPLETED", "FAILED"}:
                    break
            assert status["status"] == "COMPLETED", status
        assert started["freeOnly"] is True
        assert status["paidApiCalls"] == 0
        assert status["emailsFound"] == 1
        assert len(persisted) == 1
        assert persisted[0][0:3] == (ORG_ID, LEAD_ID, COMPANY_ID)
        assert persisted[0][3]["main_email"] == "contact@fixture.test"
        assert persisted[0][4][0]["source_url"] == "https://fixture.test/team"
        assert persisted[0][4][0]["email_status"] == EmailStatus.UNVERIFIED.value
    finally:
        main._lead_enrichment_jobs.clear()
        main._lead_enrichment_inflight.clear()
        main._lead_enrichment_latest.clear()
