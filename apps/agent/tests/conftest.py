"""Tests must never use the developer's local keys, database, API callback or network."""

import socket

import pytest

from config import settings

_LOCAL_HOSTS = {None, "", "localhost", "127.0.0.1", "::1"}
_real_getaddrinfo = socket.getaddrinfo


def _local_only(host, *args, **kwargs):
    name = host.decode() if isinstance(host, bytes) else host
    if name not in _LOCAL_HOSTS:
        raise socket.gaierror(f"network is blocked in tests: {name}")
    return _real_getaddrinfo(host, *args, **kwargs)


@pytest.fixture(autouse=True)
def _isolate_from_local_config(monkeypatch, request):
    for name in type(settings).model_fields:
        if "API_KEY" in name or "SECRET" in name or "TOKEN" in name:
            monkeypatch.setattr(settings, name, "")
    monkeypatch.setattr(settings, "API_CALLBACK_URL", "")
    monkeypatch.setattr(settings, "DATABASE_URL", "postgresql://test:test@127.0.0.1:1/none")
    monkeypatch.setattr(
        settings,
        "PAID_PROVIDER_ALLOWLIST",
        {"serper", "tavily", "brave", "google_places", "apollo", "prospeo", "cufinder", "hunter", "zerobounce", "anthropic", "openai", "fallback_openai_compat"},
    )
    test_path = request.node.nodeid.split("::", 1)[0].replace("\\", "/")
    if not test_path.endswith("/test_free_only_provider_lockdown.py"):
        from tools import provider_policy

        monkeypatch.setattr(provider_policy, "FREE_ONLY_LOCKDOWN", False)
    # Crawler tests rely on the defaults, not on whatever the local .env holds.
    for name, field in type(settings).model_fields.items():
        # Same for extraction switches: the owner's .env may turn them ON, but
        # tests pin the code defaults and opt in per test with monkeypatch.
        if name.startswith(("SCRAPER_", "EXTRACT_")):
            monkeypatch.setattr(settings, name, field.default)
    monkeypatch.setattr(socket, "getaddrinfo", _local_only)
