"""Offline A8 integration tests for the Gemini-only final evidence validator."""

import asyncio
from datetime import datetime, timedelta, timezone
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from config import settings
from models.enums import LeadCategory, LeadStatus
from tools.claims import ClaimProposal, SourceDocument, validate_claim
from tools.llm import LLMClient


NOW = datetime.now(timezone.utc) - timedelta(minutes=5)
ORG_ID = "tenant-a"
COMPANY_ID = "example.test"
COMPANY_TEXT = (
    "Our head office is located in Karachi. "
    "We are a food manufacturer. "
    "We distribute food products across Pakistan."
)


class MemoryQuota:
    def __init__(self, result="RESERVED", error=None):
        self.result = result
        self.error = error
        self.calls = 0

    async def reserve(self, _cap, _rpm):
        self.calls += 1
        if self.error:
            raise self.error
        return self.result


class MockGemini:
    def __init__(self, statuses):
        self.statuses = statuses
        self.ainvoke = AsyncMock(side_effect=self._reply)

    async def _reply(self, messages):
        payload = json.loads(messages[-1].content)["claims"]
        response = {item["claim_id"]: self.statuses[item["field"]] for item in payload}
        return SimpleNamespace(content=json.dumps(response), response_metadata={})


def _claim_records(*, retrieved_at=NOW):
    source = SourceDocument.from_text(
        org_id=ORG_ID,
        company_id=COMPANY_ID,
        url="https://example.test/about",
        text=COMPANY_TEXT,
        retrieved_at=retrieved_at,
        source_type="official_website",
        ttl_days=21,
    )
    facts = [
        ("company.city", "Karachi", "Our head office is located in Karachi."),
        ("company.industry", "food", "We are a food manufacturer."),
        ("company.operation", "distribute", "We distribute food products across Pakistan."),
    ]
    claims = []
    for field, value, excerpt in facts:
        proposal = ClaimProposal(
            org_id=ORG_ID,
            company_id=COMPANY_ID,
            subject_id=COMPANY_ID,
            subject_type="COMPANY",
            field=field,
            value=value,
            source_document_id=source.id,
            excerpt=excerpt,
        )
        claims.append(validate_claim(proposal, source, company_domain=COMPANY_ID, now=NOW))
    return source, claims


def _company_with_evidence(*, claims=None, source=None):
    raw = {"org_id": ORG_ID}
    if source is not None:
        raw["evidence_sources"] = [source.model_dump(mode="json")]
        # Layer G retains this bounded sample. A8 may rehydrate only when it
        # exactly reproduces the stored source content hash.
        raw["website_text_sample"] = source.text[:2000]
    if claims is not None:
        raw["evidence_claims"] = [claim.model_dump(mode="json") if hasattr(claim, "model_dump") else claim
                                  for claim in claims]
    return {
        "id": COMPANY_ID,
        "_company_key": COMPANY_ID,
        "name": "Example Foods",
        "domain": COMPANY_ID,
        "website": "https://example.test/",
        "city": "Karachi",
        "industry": "Food & Beverage",
        "has_website": True,
        "raw_data": raw,
    }


def _state(company):
    return {
        "org_id": ORG_ID,
        "campaign_id": None,
        "config": {"skip_db_persist": True},
        "enriched_companies": [company],
        "opportunities_by_company": {COMPANY_ID: [
            {"service": "WMS", "confidence": 0.95, "need_status": "CONFIRMED"},
        ]},
        "decision_makers_by_company": {COMPANY_ID: []},
        "evidences_by_company": {COMPANY_ID: [
            {"source_reliability": 0.95, "observed_at": NOW.isoformat()},
        ]},
    }


def _run_a8(company):
    from orchestrator.nodes import scoring_node

    result = asyncio.run(scoring_node(_state(company)))
    return result["scored_leads"][0], result.get("provider_calls") or {}


def _legacy_fields(lead):
    return {
        "lead_score": lead["lead_score"],
        "lead_category": lead["lead_category"],
        "status": lead["status"],
        "scoring_breakdown": lead["scoring_breakdown"],
        "reviewReasons": lead["metadata"]["reviewReasons"],
    }


def _configure_gemini(monkeypatch, *, cap, rpm, quota, model):
    monkeypatch.setattr(settings, "GEMINI_DAILY_CALL_CAP", cap)
    monkeypatch.setattr(settings, "GEMINI_RPM", rpm)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "offline-dummy-key")
    monkeypatch.setattr("tools.llm._DEFAULT_GEMINI_QUOTA_COUNTER", quota)
    monkeypatch.setattr(LLMClient, "_build_chat_model", lambda _self: model)


def test_cap_zero_is_visible_in_shadow_and_preserves_legacy_scoring(monkeypatch):
    source, claims = _claim_records()
    model = MockGemini({})
    quota = MemoryQuota()
    _configure_gemini(monkeypatch, cap=0, rpm=0, quota=quota, model=model)

    lead, ledger = _run_a8(_company_with_evidence(claims=claims, source=source))
    legacy_lead, _ = _run_a8(_company_with_evidence())
    validation = lead["metadata"]["evidenceShadow"]["geminiValidation"]

    assert validation["status"] == "BLOCKED"
    assert validation["reason"]
    assert all(item["validation_status"] == "PENDING_VALIDATION" for item in validation["verdicts"].values())
    assert all(not item["accepted"] for item in validation["verdicts"].values())
    assert all(item["reason"] for item in validation["verdicts"].values())
    assert _legacy_fields(lead) == _legacy_fields(legacy_lead)
    assert lead["status"] == LeadStatus.QUALIFIED.value
    assert lead["lead_category"] in {item.value for item in LeadCategory}
    assert model.ainvoke.await_count == 0
    assert quota.calls == 0
    assert set(ledger) <= {"gemini"}
    assert ledger["gemini"]["lastFailure"] == "BLOCKED"


def test_mocked_gemini_verdicts_are_audit_only_and_do_not_change_lead(monkeypatch):
    source, claims = _claim_records()
    model = MockGemini({
        "company.city": "SUPPORTED",
        "company.industry": "UNSUPPORTED",
        "company.operation": "UNCLEAR",
    })
    quota = MemoryQuota()
    _configure_gemini(monkeypatch, cap=1, rpm=1, quota=quota, model=model)

    lead, ledger = _run_a8(_company_with_evidence(claims=claims, source=source))
    legacy_lead, _ = _run_a8(_company_with_evidence())
    validation = lead["metadata"]["evidenceShadow"]["geminiValidation"]
    verdicts = validation["verdicts"]

    assert validation["status"] == "OK"
    assert len(verdicts) == 3
    by_field = {item["field"]: item for item in verdicts.values()}
    assert by_field["company.city"]["verdict"] == "SUPPORTED"
    assert by_field["company.city"]["accepted"] is True
    assert by_field["company.industry"]["verdict"] == "UNSUPPORTED"
    assert by_field["company.industry"]["accepted"] is False
    assert by_field["company.operation"]["verdict"] == "UNCLEAR"
    assert by_field["company.operation"]["validation_status"] == "PENDING_VALIDATION"
    assert by_field["company.operation"]["accepted"] is False
    assert _legacy_fields(lead) == _legacy_fields(legacy_lead)
    assert model.ainvoke.await_count == 1
    assert quota.calls == 1
    assert set(ledger) == {"gemini"}
    assert ledger["gemini"]["answered"] == 1


@pytest.mark.parametrize("mutation", ["tampered_hash", "stale", "foreign_tenant", "missing_source"])
def test_corrupt_stale_and_foreign_claims_never_reach_gemini(monkeypatch, mutation):
    source, claims = _claim_records()
    claim = claims[0]
    if mutation == "tampered_hash":
        claim = claim.model_copy(update={"source_content_hash": "0" * 64})
    elif mutation == "stale":
        claim = claim.model_copy(update={"status": "STALE"})
    elif mutation == "foreign_tenant":
        claim = claim.model_copy(update={"org_id": "tenant-foreign"})
    else:
        source = None
    model = MockGemini({})
    quota = MemoryQuota()
    _configure_gemini(monkeypatch, cap=1, rpm=1, quota=quota, model=model)

    lead, ledger = _run_a8(_company_with_evidence(claims=[claim], source=source))
    validation = lead["metadata"]["evidenceShadow"]["geminiValidation"]

    assert validation["status"] == "BLOCKED"
    assert len(validation["verdicts"]) == 1
    decision = next(iter(validation["verdicts"].values()))
    assert decision["validation_status"] == "PENDING_VALIDATION"
    assert decision["accepted"] is False
    assert model.ainvoke.await_count == 0
    assert quota.calls == 0
    assert set(ledger) <= {"gemini"}


@pytest.mark.parametrize(
    ("quota_result", "quota_error", "expected_status"),
    [("CAP_REACHED", None, "BLOCKED"), (None, RuntimeError("store unavailable"), "QUOTA_UNAVAILABLE")],
)
def test_quota_exhaustion_and_store_failure_fail_closed_without_scoring_crash(
    monkeypatch, quota_result, quota_error, expected_status,
):
    source, claims = _claim_records()
    model = MockGemini({})
    quota = MemoryQuota(result=quota_result, error=quota_error)
    _configure_gemini(monkeypatch, cap=1, rpm=1, quota=quota, model=model)

    lead, ledger = _run_a8(_company_with_evidence(claims=claims, source=source))
    validation = lead["metadata"]["evidenceShadow"]["geminiValidation"]

    assert lead["lead_score"] >= 60
    assert lead["status"] == LeadStatus.QUALIFIED.value
    assert validation["status"] == expected_status
    assert validation["reason"]
    assert all(item["validation_status"] == "PENDING_VALIDATION" for item in validation["verdicts"].values())
    assert all(item["reason"] for item in validation["verdicts"].values())
    assert model.ainvoke.await_count == 0
    assert quota.calls == 1
    assert ledger["gemini"]["failed"] == 1
    assert ledger["gemini"]["lastFailure"] == "BLOCKED"
    assert set(ledger) == {"gemini"}
