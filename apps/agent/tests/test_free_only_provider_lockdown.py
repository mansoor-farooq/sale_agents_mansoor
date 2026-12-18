"""Offline production-default coverage for the global free-only lock."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from config import settings
from agents.a8_scorer import LeadScoringAgent
from sources.layer_e_search import SearchEngineSource
from sources.layer_i_b2b import B2BProviderSource
from sources.layer_k_places import GooglePlacesSource
from sources.waterfall import SourceWaterfall
from tools import provider_policy
from tools.email_verify import verify_email
from tools.llm import LLMClient
from tools.run_context import ProviderStatus, run_scope


PAID_PROVIDERS = {
    "serper", "tavily", "brave", "google_places", "apollo", "prospeo",
    "cufinder", "hunter", "zerobounce", "anthropic", "openai",
    "fallback_openai_compat",
}


def _configure_all_paid_providers(monkeypatch):
    monkeypatch.setattr(provider_policy, "FREE_ONLY_LOCKDOWN", True)
    monkeypatch.setattr(settings, "PAID_PROVIDER_ALLOWLIST", set(PAID_PROVIDERS))
    for name in (
        "SERPER_API_KEY", "TAVILY_API_KEY", "BRAVE_SEARCH_API_KEY",
        "GOOGLE_PLACES_API_KEY", "APOLLO_API_KEY", "APOLLO_API_KEY_FALLBACK",
        "PROSPEO_API_KEY", "CUFINDER_API_KEY", "HUNTER_API_KEY",
        "ZEROBOUNCE_API_KEY", "ZEROBOUNCE_API_KEY_FALLBACK",
        "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "FALLBACK_LLM_API_KEY",
    ):
        monkeypatch.setattr(settings, name, "dummy-test-key")
    monkeypatch.setattr(settings, "APOLLO_ENRICH_PER_COMPANY", 1)
    monkeypatch.setattr(settings, "BRAVE_STORAGE_PERMITTED", True)


def test_production_default_lock_blocks_all_12_allowlisted_providers_before_io(monkeypatch):
    assert provider_policy.FREE_ONLY_LOCKDOWN is True
    _configure_all_paid_providers(monkeypatch)

    http_client = MagicMock(name="AsyncClient")
    for module in (
        "sources.layer_e_search", "sources.layer_i_b2b",
        "sources.layer_k_places", "tools.email_verify",
    ):
        monkeypatch.setattr(f"{module}.httpx.AsyncClient", http_client)

    search_cache = MagicMock()
    b2b_cache = MagicMock()
    places_cache = MagicMock()
    email_cache = MagicMock()
    search_limiter = AsyncMock()
    b2b_limiter = AsyncMock()
    places_limiter = AsyncMock()
    email_limiter = AsyncMock()
    search = SearchEngineSource(cache=search_cache, rate_limiter=search_limiter)
    b2b = B2BProviderSource(cache=b2b_cache, rate_limiter=b2b_limiter)
    places = GooglePlacesSource(cache=places_cache, rate_limiter=places_limiter)
    monkeypatch.setattr("tools.email_verify._check_mx_sync", lambda _domain: (True, "mx_found"))

    llm_clients = []
    llm_models = []
    llm_limiters = []
    for name, primary, fallback in (
        ("anthropic", "anthropic", None),
        ("openai", "openai", None),
        ("fallback_openai_compat", None, "fallback_openai_compat"),
    ):
        client = LLMClient(provider=name if name != "fallback_openai_compat" else "anthropic")
        model = MagicMock(name=f"{name}-model")
        model.ainvoke = AsyncMock()
        limiter = AsyncMock()
        client.rate_limiter = limiter
        monkeypatch.setattr(
            client,
            "_build_chat_model_with_provider",
            lambda primary=primary, model=model: (model, primary) if primary else (None, None),
        )
        monkeypatch.setattr(
            client, "_build_fallback_chat_model", lambda fallback=fallback, model=model: model if fallback else None
        )
        llm_clients.append(client)
        llm_models.append(model)
        llm_limiters.append(limiter)

    with run_scope("org-free-only") as ledger:
        assert asyncio.run(search.search("buyers in Karachi")) == []
        assert asyncio.run(b2b.search_domain_contacts("example.test")) == []
        assert asyncio.run(places.discover({"city": "Karachi", "industry": "FMCG"})) == []
        email_result = asyncio.run(verify_email(
            "sales@example.test", cache=email_cache, rate_limiter=email_limiter, allow_paid=True,
        ))
        for client in llm_clients:
            assert asyncio.run(client.agenerate("system", "bounded test prompt")) is None

    assert email_result["provider"] == "dns_mx_fallback"
    assert email_result["status"] == "LIKELY_VALID"
    http_client.assert_not_called()
    for cache in (search_cache, b2b_cache, places_cache, email_cache):
        cache.get.assert_not_called()
    for limiter in (search_limiter, b2b_limiter, places_limiter, email_limiter, *llm_limiters):
        limiter.acquire.assert_not_awaited()
    for model in llm_models:
        model.ainvoke.assert_not_awaited()
    for provider in PAID_PROVIDERS:
        assert not provider_policy.is_allowed(provider)
        assert ledger[provider]["lastFailure"] == ProviderStatus.BLOCKED.value
        assert ledger[provider]["lastFailureReason"] == "disabled_by_free_only_policy"


def test_lock_is_not_disabled_by_application_config_or_environment(monkeypatch):
    _configure_all_paid_providers(monkeypatch)
    monkeypatch.setenv("FREE_ONLY_LOCKDOWN", "false")

    with run_scope("org-free-only") as ledger:
        assert not provider_policy.is_allowed("serper")
        assert not provider_policy.guard("serper", "search")

    assert ledger["serper"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert ledger["serper"]["lastFailureReason"] == "disabled_by_free_only_policy"


def test_free_only_lock_blocks_gemini_even_when_caps_allow(monkeypatch):
    _configure_all_paid_providers(monkeypatch)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "dummy-test-key")
    monkeypatch.setattr(settings, "GEMINI_DAILY_CALL_CAP", 1)
    monkeypatch.setattr(settings, "GEMINI_RPM", 1)

    class Quota:
        async def reserve(self, daily_cap, rpm_limit):
            assert daily_cap == 1
            assert rpm_limit == 1
            return "RESERVED"

    client = LLMClient(provider="gemini", gemini_quota_counter=Quota())
    response = SimpleNamespace(
        content=json.dumps({"claim-1": "SUPPORTED"}), response_metadata={},
    )
    model = MagicMock()
    model.ainvoke = AsyncMock(return_value=response)
    monkeypatch.setattr(client, "_resolve_chat_provider", lambda: "gemini")
    monkeypatch.setattr(client, "_build_chat_model", lambda: model)
    monkeypatch.setattr(client, "_build_fallback_chat_model", AsyncMock(
        side_effect=AssertionError("Gemini validator attempted a fallback")
    ))
    payload = [{
        "claim_id": "claim-1",
        "field": "company.city",
        "value": "Karachi",
        "quoted_excerpt": "Head office is in Karachi.",
        "bounded_source_context": "About us. Head office is in Karachi.",
    }]

    with run_scope("org-free-only") as ledger:
        result = asyncio.run(client.validate_evidence_payload(payload))

    assert result["status"] == "BLOCKED"
    model.ainvoke.assert_not_awaited()
    assert ledger["gemini"]["lastFailureReason"] == "disabled_by_free_only_policy"


def test_free_only_scoring_does_not_schedule_gemini_validation(monkeypatch):
    _configure_all_paid_providers(monkeypatch)
    from agents import a8_scorer

    validator = AsyncMock(return_value={"status": "OK", "decisions": []})
    monkeypatch.setattr(a8_scorer, "validate_evidence", validator)
    result = asyncio.run(LeadScoringAgent()._aexecute({
        "org_id": "org-free-only",
        "enriched_companies": [{"id": "company-1", "name": "Fixture Company", "_company_key": "fixture"}],
        "opportunities_by_company": {},
        "decision_makers_by_company": {},
        "evidences_by_company": {},
    }))

    assert len(result["scored_leads"]) == 1
    validator.assert_not_awaited()
    assert result["scored_leads"][0]["metadata"]["evidenceShadow"]["geminiValidation"]["status"] == "SKIPPED"


def test_generic_gemini_generation_stays_blocked_with_enabled_caps(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "dummy-test-key")
    monkeypatch.setattr(settings, "GEMINI_DAILY_CALL_CAP", 1)
    monkeypatch.setattr(settings, "GEMINI_RPM", 1)
    client = LLMClient(provider="gemini")
    model_builder = MagicMock(side_effect=AssertionError("generic Gemini model built"))
    monkeypatch.setattr(client, "_build_chat_model", model_builder)

    with run_scope("org-free-only") as ledger:
        assert asyncio.run(client.agenerate("system", "generic generation")) is None

    model_builder.assert_not_called()
    assert ledger["gemini"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert ledger["gemini"]["lastFailureReason"] == "disabled_by_free_only_policy"


def test_waterfall_never_selects_google_places_from_flags_or_tenant_rows(monkeypatch):
    _configure_all_paid_providers(monkeypatch)
    waterfall = SourceWaterfall(cache=MagicMock(), rate_limiter=AsyncMock())
    monkeypatch.setattr(waterfall, "layers_for_discovery_mode", lambda _mode: [])
    places_discover = AsyncMock(return_value=[])
    monkeypatch.setattr(waterfall.layer_k, "discover", places_discover)

    with run_scope("org-free-only") as ledger:
        results = asyncio.run(waterfall.discover_companies(
            "INDUSTRY_DISCOVERY",
            {"enableGooglePlaces": True, "enable_google_places": True},
            source_configs=[{
                "code": "LAYER_K_PLACES", "enabled": True, "isActive": True,
                "permissionStatus": "APPROVED", "healthStatus": "HEALTHY",
            }],
        ))

    assert results == []
    places_discover.assert_not_awaited()
    assert ledger["google_places"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert ledger["google_places"]["lastFailureReason"] == "disabled_by_free_only_policy"
