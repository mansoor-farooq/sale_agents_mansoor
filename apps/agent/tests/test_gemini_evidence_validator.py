"""Offline tests for the Gemini-only final evidence validation boundary."""

import asyncio
from datetime import datetime, timezone
import hashlib
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from config import settings
from tools.claims import ClaimProposal, SourceDocument, validate_claim, validate_evidence
from tools.llm import GeminiQuotaCounter, LLMClient
from tools.run_context import ProviderStatus, run_scope

NOW = datetime(2026, 12, 11, 15, 30, tzinfo=timezone.utc)


def _claim():
    text = "Our head office is located in Karachi. We are a food manufacturer."
    source = SourceDocument.from_text(
        org_id="tenant-a", company_id="company-a", url="https://company.example.test/about",
        text=text, retrieved_at=NOW, source_type="official_website", ttl_days=21,
    )
    proposal = ClaimProposal(
        org_id="tenant-a", company_id="company-a", subject_id="company-a", subject_type="COMPANY",
        field="company.city", value="Karachi", source_document_id=source.id,
        excerpt="Our head office is located in Karachi.",
    )
    claim = validate_claim(proposal, source, company_domain="company.example.test", now=NOW)
    return claim, source


class InMemoryQuota:
    def __init__(self, *, fail=False):
        self.used = 0
        self.attempts = 0
        self.fail = fail

    async def reserve(self, daily_cap, rpm_limit):
        self.attempts += 1
        if self.fail:
            raise OSError("quota storage unavailable")
        if self.used >= daily_cap:
            return "CAP_REACHED"
        if self.used >= rpm_limit:
            return "RPM_LIMIT"
        self.used += 1
        return "RESERVED"


class FakeRedisQuotaStore:
    def __init__(self):
        self.values = {}
        self.sorted_sets = {}

    async def ping(self):
        return True

    async def eval(self, script, key_count, daily_key, rpm_key, cap, rpm, _day_ttl,
                   _rpm_ttl, now_ms, nonce):
        assert key_count == 2
        assert "INCR" in script and "ZREMRANGEBYSCORE" in script and "ZADD" in script
        day_count = self.values.get(daily_key, 0)
        recent = [entry for entry in self.sorted_sets.get(rpm_key, []) if entry[0] > now_ms - 60000]
        if day_count >= cap:
            return 1
        if len(recent) >= rpm:
            return 2
        self.values[daily_key] = day_count + 1
        recent.append((now_ms, nonce))
        self.sorted_sets[rpm_key] = recent
        return 0


class FakeGemini:
    def __init__(self, answers):
        self.answers = list(answers)
        self.ainvoke = AsyncMock(side_effect=self._answer)

    async def _answer(self, messages):
        assert "Do not use web search, tools" in messages[0].content
        user = json.loads(messages[1].content)
        assert set(user) == {"claims"}
        for item in user["claims"]:
            assert set(item) == {"claim_id", "field", "value", "quoted_excerpt", "bounded_source_context"}
            assert item["quoted_excerpt"] in item["bounded_source_context"]
            assert len(item["bounded_source_context"]) <= 2000
        return SimpleNamespace(content=self.answers.pop(0), response_metadata={})


def _client(monkeypatch, *, cap=1, rpm=10, answers=None, quota=None):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "dummy-test-key")
    monkeypatch.setattr(settings, "GEMINI_DAILY_CALL_CAP", cap)
    monkeypatch.setattr(settings, "GEMINI_RPM", rpm)
    model = FakeGemini(answers or [])
    client = LLMClient(provider="gemini", gemini_quota_counter=quota or InMemoryQuota())
    monkeypatch.setattr(client, "_build_chat_model", lambda: model)
    monkeypatch.setattr(client, "_resolve_chat_provider", lambda: "gemini")
    fallback = AsyncMock(side_effect=AssertionError("validator attempted a fallback"))
    monkeypatch.setattr(client, "_build_fallback_chat_model", fallback)
    return client, model, fallback


def _run(claim, source, client):
    return asyncio.run(validate_evidence(
        [claim], [source], org_id="tenant-a", company_id="company-a",
        company_domain="company.example.test", llm=client, now=NOW,
    ))


def test_zero_cap_blocks_all_gemini_calls_and_keeps_claim_pending(monkeypatch):
    claim, source = _claim()
    quota = InMemoryQuota()
    client, model, fallback = _client(monkeypatch, cap=0, rpm=0, quota=quota)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
    with run_scope("tenant-a") as ledger:
        result = _run(claim, source, client)
    decision = result["decisions"][0]
    assert result["status"] == "BLOCKED"
    assert decision["verdict"] == decision["validation_status"] == "PENDING_VALIDATION"
    assert decision["accepted"] is False
    assert quota.attempts == 0
    model.ainvoke.assert_not_awaited()
    fallback.assert_not_called()
    assert ledger["gemini"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert ledger["gemini"]["lastFailureReason"] == "final_validator_only_and_daily_cap_zero"


def test_n_calls_at_cap_n_then_call_n_plus_one_is_blocked(monkeypatch):
    claim, source = _claim()
    quota = InMemoryQuota()
    client, model, fallback = _client(monkeypatch, cap=2, rpm=10,
        answers=[json.dumps({claim.id: "SUPPORTED"}), json.dumps({claim.id: "SUPPORTED"})], quota=quota)
    with run_scope("tenant-a") as ledger:
        first = _run(claim, source, client)
        second = _run(claim, source, client)
        overflow = _run(claim, source, client)
    assert first["decisions"][0]["accepted"] is True
    assert second["decisions"][0]["accepted"] is True
    assert overflow["decisions"][0]["validation_status"] == "PENDING_VALIDATION"
    assert overflow["decisions"][0]["accepted"] is False
    assert model.ainvoke.await_count == 2
    assert quota.attempts == 3 and quota.used == 2
    fallback.assert_not_called()
    assert ledger["gemini"]["lastFailureReason"] == "daily_cap_reached"


def test_quota_store_failure_fails_closed_with_visible_ledger_reason(monkeypatch):
    claim, source = _claim()
    quota = InMemoryQuota(fail=True)
    client, model, fallback = _client(monkeypatch, cap=5, rpm=5, quota=quota)
    with run_scope("tenant-a") as ledger:
        result = _run(claim, source, client)
    assert result["status"] == "QUOTA_UNAVAILABLE"
    assert result["decisions"][0]["validation_status"] == "PENDING_VALIDATION"
    assert result["decisions"][0]["accepted"] is False
    model.ainvoke.assert_not_awaited()
    fallback.assert_not_called()
    assert ledger["gemini"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert ledger["gemini"]["lastFailureReason"] == "quota_unavailable"


def test_redis_quota_counter_persists_daily_cap_and_rolling_rpm_state():
    store = FakeRedisQuotaStore()
    cap_counter_a = GeminiQuotaCounter(client=store)
    cap_counter_b = GeminiQuotaCounter(client=store)
    assert asyncio.run(cap_counter_a.reserve(1, 5, now=NOW)) == "RESERVED"
    assert asyncio.run(cap_counter_b.reserve(1, 5, now=NOW)) == "CAP_REACHED"

    later_minute = NOW.replace(day=12)
    rpm_counter_a = GeminiQuotaCounter(client=store)
    rpm_counter_b = GeminiQuotaCounter(client=store)
    assert asyncio.run(rpm_counter_a.reserve(5, 1, now=later_minute)) == "RESERVED"
    assert asyncio.run(rpm_counter_b.reserve(5, 1, now=later_minute)) == "RPM_LIMIT"


def test_supported_model_proposal_cannot_override_quote_or_hash_mismatch():
    claim, source = _claim()
    corrupt_text = "Different text without the quoted office location."
    corrupt_source = source.model_copy(update={
        "text": corrupt_text,
        "content_hash": hashlib.sha256(corrupt_text.encode()).hexdigest(),
    })

    class WouldSupport:
        validate_evidence_payload = AsyncMock(return_value={"status": "OK", "verdicts": {claim.id: "SUPPORTED"}})

    result = _run(claim, corrupt_source, WouldSupport())
    assert result["decisions"][0]["accepted"] is False
    assert result["decisions"][0]["validation_status"] == "PENDING_VALIDATION"
    WouldSupport.validate_evidence_payload.assert_not_awaited()


@pytest.mark.parametrize("change", ["tenant", "stale", "retrieved_at"])
def test_tenant_or_freshness_failure_cannot_reach_gemini(monkeypatch, change):
    claim, source = _claim()
    if change == "tenant":
        claim = claim.model_copy(update={"org_id": "tenant-b"})
    elif change == "stale":
        claim = claim.model_copy(update={"status": "STALE"})
    else:
        from datetime import timedelta
        claim = claim.model_copy(update={"retrieved_at": NOW + timedelta(days=1)})

    class WouldSupport:
        validate_evidence_payload = AsyncMock(return_value={"status": "OK", "verdicts": {claim.id: "SUPPORTED"}})

    result = _run(claim, source, WouldSupport())
    assert result["decisions"][0]["accepted"] is False
    assert result["decisions"][0]["validation_status"] == "PENDING_VALIDATION"
    WouldSupport.validate_evidence_payload.assert_not_awaited()


def test_unclear_verdict_remains_pending_and_unaccepted(monkeypatch):
    claim, source = _claim()
    client, model, _fallback = _client(monkeypatch, cap=5, rpm=5,
        answers=[json.dumps({claim.id: "UNCLEAR"})])
    result = _run(claim, source, client)
    decision = result["decisions"][0]
    assert decision["verdict"] == "UNCLEAR"
    assert decision["validation_status"] == "PENDING_VALIDATION"
    assert decision["accepted"] is False
    assert decision["claim_status_unchanged"] == "VERIFIED"
    model.ainvoke.assert_awaited_once()


def test_non_strict_json_response_does_not_produce_a_verdict(monkeypatch):
    claim, source = _claim()
    duplicated = '{"' + claim.id + '":"SUPPORTED","' + claim.id + '":"UNCLEAR"}'
    client, model, _fallback = _client(monkeypatch, cap=4, rpm=4, answers=[duplicated])
    with run_scope("tenant-a") as ledger:
        result = _run(claim, source, client)
    assert result["status"] == "ERROR"
    assert result["decisions"][0]["validation_status"] == "PENDING_VALIDATION"
    assert result["decisions"][0]["accepted"] is False
    assert ledger["gemini"]["lastFailureReason"] == "invalid_structured_validator_response"
    model.ainvoke.assert_awaited_once()


@pytest.mark.parametrize("provider", ["anthropic", "openai", "fallback_openai_compat"])
def test_final_validator_never_uses_another_provider_or_fallback(monkeypatch, provider):
    monkeypatch.setattr(settings, "GEMINI_DAILY_CALL_CAP", 4)
    monkeypatch.setattr(settings, "GEMINI_RPM", 4)
    client = LLMClient(provider=provider, gemini_quota_counter=InMemoryQuota())
    primary = AsyncMock(side_effect=AssertionError("wrong provider called"))
    fallback = AsyncMock(side_effect=AssertionError("fallback provider called"))
    monkeypatch.setattr(client, "_build_chat_model", primary)
    monkeypatch.setattr(client, "_build_fallback_chat_model", fallback)
    with run_scope("tenant-a") as ledger:
        result = asyncio.run(client.validate_evidence_payload([{
            "claim_id": "claim-1", "field": "company.city", "value": "Karachi",
            "quoted_excerpt": "Karachi", "bounded_source_context": "Karachi",
        }]))
    assert result["status"] == "BLOCKED"
    primary.assert_not_called()
    fallback.assert_not_called()
    assert ledger[provider]["lastFailureReason"] == "gemini_only_validator"


def test_generic_gemini_agenerate_stays_blocked_even_when_cap_is_enabled(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "dummy-test-key")
    monkeypatch.setattr(settings, "GEMINI_DAILY_CALL_CAP", 4)
    monkeypatch.setattr(settings, "GEMINI_RPM", 4)
    client = LLMClient(provider="gemini")
    model_builder = AsyncMock(side_effect=AssertionError("generic model call attempted"))
    fallback_builder = AsyncMock(side_effect=AssertionError("generic fallback attempted"))
    monkeypatch.setattr(client, "_build_chat_model", model_builder)
    monkeypatch.setattr(client, "_build_fallback_chat_model", fallback_builder)
    with run_scope("tenant-a") as ledger:
        assert asyncio.run(client.agenerate("system", "generic prompt")) is None
    model_builder.assert_not_called()
    fallback_builder.assert_not_called()
    assert ledger["gemini"]["lastFailureReason"] == "final_validator_only_and_daily_cap_zero"
