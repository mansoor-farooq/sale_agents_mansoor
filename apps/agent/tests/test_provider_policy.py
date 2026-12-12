from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

from config import settings
from sources.layer_e_search import SearchEngineSource
from sources.layer_i_b2b import B2BProviderSource
from sources.layer_k_places import GooglePlacesSource
from tools.email_verify import verify_email
from tools.llm import LLMClient
from tools.provider_policy import guard
from tools.run_context import ProviderStatus, run_scope


def _set_empty_allowlist(monkeypatch):
    monkeypatch.setattr(settings, "PAID_PROVIDER_ALLOWLIST", set())


def test_search_providers_are_blocked_before_cache_or_http(monkeypatch):
    _set_empty_allowlist(monkeypatch)
    for name in ("SERPER_API_KEY", "TAVILY_API_KEY", "BRAVE_SEARCH_API_KEY"):
        monkeypatch.setattr(settings, name, "dummy-test-key")
    monkeypatch.setattr(settings, "BRAVE_STORAGE_PERMITTED", True)
    cache = MagicMock()
    source = SearchEngineSource(cache=cache)
    http = MagicMock()
    monkeypatch.setattr("sources.layer_e_search.httpx.AsyncClient", http)

    with run_scope("org-test") as calls:
        assert asyncio.run(source.search("buyer company")) == []

    http.assert_not_called()
    cache.get.assert_not_called()
    for provider in ("serper", "tavily", "brave"):
        assert calls[provider]["lastFailure"] == ProviderStatus.BLOCKED.value
        assert calls[provider]["lastFailureReason"] == "disabled_by_free_only_policy"


def test_b2b_providers_are_blocked_before_cached_contacts_or_http(monkeypatch):
    _set_empty_allowlist(monkeypatch)
    for name in ("APOLLO_API_KEY", "PROSPEO_API_KEY", "CUFINDER_API_KEY", "HUNTER_API_KEY"):
        monkeypatch.setattr(settings, name, "dummy-test-key")
    cache = MagicMock()
    cache.get.return_value = [{"provider": "apollo", "business_email": "test@example.org"}]
    source = B2BProviderSource(cache=cache)
    http = MagicMock()
    monkeypatch.setattr("sources.layer_i_b2b.httpx.AsyncClient", http)

    with run_scope("org-test") as calls:
        assert asyncio.run(source.search_domain_contacts("example.org")) == []

    http.assert_not_called()
    cache.get.assert_not_called()
    for provider in ("apollo", "prospeo", "cufinder", "hunter"):
        assert calls[provider]["lastFailure"] == ProviderStatus.BLOCKED.value


def test_google_places_is_blocked_before_cache_or_http(monkeypatch):
    _set_empty_allowlist(monkeypatch)
    monkeypatch.setattr(settings, "GOOGLE_PLACES_API_KEY", "dummy-test-key")
    cache = MagicMock()
    source = GooglePlacesSource(cache=cache)
    http = MagicMock()
    monkeypatch.setattr("sources.layer_k_places.httpx.AsyncClient", http)

    with run_scope("org-test") as calls:
        assert asyncio.run(source.discover({"city": "Karachi", "industry": "FMCG"})) == []

    http.assert_not_called()
    cache.get.assert_not_called()
    assert calls["google_places"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert calls["google_places"]["lastFailureReason"] == "disabled_by_free_only_policy"


def test_zerobounce_is_blocked_and_dns_mx_is_not_mailbox_verification(monkeypatch):
    _set_empty_allowlist(monkeypatch)
    monkeypatch.setattr(settings, "ZEROBOUNCE_API_KEY", "dummy-test-key")
    monkeypatch.setattr("tools.email_verify._check_mx_sync", lambda domain: (True, "mx_found"))
    cache = MagicMock()
    http = MagicMock()
    monkeypatch.setattr("tools.email_verify.httpx.AsyncClient", http)

    with run_scope("org-test") as calls:
        result = asyncio.run(verify_email("sales@example.org", cache=cache, allow_paid=True))

    http.assert_not_called()
    assert result["status"] == "LIKELY_VALID"
    assert result["provider"] == "dns_mx_fallback"
    assert calls["zerobounce"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert calls["zerobounce"]["lastFailureReason"] == "disabled_by_free_only_policy"


def test_non_gemini_and_generic_gemini_llm_calls_are_blocked(monkeypatch):
    _set_empty_allowlist(monkeypatch)
    monkeypatch.setattr(settings, "ANTHROPIC_API_KEY", "dummy-test-key")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "dummy-test-key")
    monkeypatch.setattr(settings, "FALLBACK_LLM_API_KEY", "")

    anthro_model = MagicMock()
    anthro_model.ainvoke = AsyncMock()
    gemini_model = MagicMock()
    gemini_model.ainvoke = AsyncMock()
    anthropic = LLMClient(provider="anthropic")
    gemini = LLMClient(provider="gemini")
    monkeypatch.setattr(anthropic, "_build_chat_model", lambda: anthro_model)
    monkeypatch.setattr(anthropic, "_build_fallback_chat_model", lambda: None)
    monkeypatch.setattr(gemini, "_build_chat_model", lambda: gemini_model)
    monkeypatch.setattr(gemini, "_build_fallback_chat_model", lambda: None)

    with run_scope("org-test") as calls:
        assert asyncio.run(anthropic.agenerate("system", "user")) is None
        assert asyncio.run(gemini.agenerate("system", "user")) is None

    anthro_model.ainvoke.assert_not_awaited()
    gemini_model.ainvoke.assert_not_awaited()
    assert calls["anthropic"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert calls["anthropic"]["lastFailureReason"] == "disabled_by_free_only_policy"
    assert calls["gemini"]["lastFailure"] == ProviderStatus.BLOCKED.value
    assert calls["gemini"]["lastFailureReason"] == "final_validator_only_and_daily_cap_zero"


def test_provider_allowlist_defaults_empty_and_gemini_caps_are_zero():
    fields = type(settings).model_fields
    assert fields["PAID_PROVIDER_ALLOWLIST"].default == set()
    assert fields["GEMINI_DAILY_CALL_CAP"].default == 0
    assert fields["GEMINI_RPM"].default == 0


def test_unknown_provider_stays_blocked_even_if_listed(monkeypatch):
    monkeypatch.setattr(settings, "PAID_PROVIDER_ALLOWLIST", {"unreviewed-provider"})
    with run_scope("org-test") as calls:
        assert not guard("unreviewed-provider", "unknown_capability")
    assert calls["unreviewed-provider"]["lastFailure"] == ProviderStatus.BLOCKED.value


def test_openai_provider_block_does_not_invoke_model_or_consume_rate_limit(monkeypatch):
    _set_empty_allowlist(monkeypatch)
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "dummy-test-key")
    monkeypatch.setattr(settings, "ANTHROPIC_API_KEY", "")
    monkeypatch.setattr(settings, "FALLBACK_LLM_API_KEY", "")
    client = LLMClient(provider="openai")
    model = MagicMock()
    model.ainvoke = AsyncMock()
    limiter = AsyncMock()
    client.rate_limiter = limiter
    monkeypatch.setattr(client, "_build_chat_model", lambda: model)
    monkeypatch.setattr(client, "_build_fallback_chat_model", lambda: None)

    with run_scope("org-test") as calls:
        assert asyncio.run(client.agenerate("system", "user")) is None

    model.ainvoke.assert_not_awaited()
    limiter.acquire.assert_not_awaited()
    assert calls["openai"]["lastFailure"] == ProviderStatus.BLOCKED.value


def test_anthropic_preference_with_only_openai_key_records_actual_provider(monkeypatch):
    monkeypatch.setattr(settings, "PAID_PROVIDER_ALLOWLIST", {"anthropic"})
    monkeypatch.setattr(settings, "ANTHROPIC_API_KEY", "")
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "dummy-test-key")
    monkeypatch.setattr(settings, "FALLBACK_LLM_API_KEY", "")
    client = LLMClient(provider="anthropic")
    model = MagicMock()
    model.ainvoke = AsyncMock()
    limiter = AsyncMock()
    client.rate_limiter = limiter
    monkeypatch.setattr(client, "_build_chat_model", lambda: model)
    monkeypatch.setattr(client, "_build_fallback_chat_model", lambda: None)

    with run_scope("org-test") as calls:
        assert asyncio.run(client.agenerate("system", "user")) is None

    model.ainvoke.assert_not_awaited()
    limiter.acquire.assert_not_awaited()
    assert "anthropic" not in calls
    assert calls["openai"]["lastFailure"] == ProviderStatus.BLOCKED.value


def test_fallback_openai_compatible_provider_is_blocked_before_rate_limit(monkeypatch):
    _set_empty_allowlist(monkeypatch)
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "")
    monkeypatch.setattr(settings, "ANTHROPIC_API_KEY", "")
    monkeypatch.setattr(settings, "FALLBACK_LLM_API_KEY", "dummy-test-key")
    client = LLMClient(provider="anthropic")
    model = MagicMock()
    model.ainvoke = AsyncMock()
    limiter = AsyncMock()
    client.rate_limiter = limiter
    monkeypatch.setattr(client, "_build_chat_model", lambda: None)
    monkeypatch.setattr(client, "_build_fallback_chat_model", lambda: model)

    with run_scope("org-test") as calls:
        assert asyncio.run(client.agenerate("system", "user")) is None

    model.ainvoke.assert_not_awaited()
    limiter.acquire.assert_not_awaited()
    assert calls["fallback_openai_compat"]["lastFailure"] == ProviderStatus.BLOCKED.value
