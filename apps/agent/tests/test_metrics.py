"""Step 0 observability: /metrics endpoint and the counters behind it."""

import asyncio

from fastapi.testclient import TestClient
import pytest

from config import settings
import main
from main import app
from models.enums import DiscoveryMode
from orchestrator.nodes import publish_progress_event
from tools import metrics

LOOPBACK = ("127.0.0.1", 50000)
REMOTE = ("203.0.113.9", 50000)
DISPATCH_BODY = {
    "campaignId": "camp_m1",
    "orgId": "org_m1",
    "mode": DiscoveryMode.INDUSTRY_DISCOVERY.value,
    "config": {"city": "Karachi"},
}


def _sample(name: str, labels: dict[str, str]) -> float:
    return metrics.REGISTRY.get_sample_value(name, labels) or 0.0


@pytest.fixture
def scheduled(monkeypatch):
    monkeypatch.setattr(main, "_schedule_in_process", lambda state: "task-metrics")
    # Keep scrapes independent of any Redis that happens to run on the dev machine.
    monkeypatch.setattr(main, "_celery_queue_depth", lambda: None)


def test_metrics_endpoint_is_internal_only(scheduled):
    with TestClient(app, client=REMOTE) as client:
        assert client.get("/metrics").status_code == 401


def test_metrics_endpoint_serves_prometheus_text(scheduled):
    with TestClient(app, client=LOOPBACK) as client:
        response = client.get("/metrics")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert "infa_dispatch_total" in response.text


def test_dispatch_increments_counter_by_execution_mode(scheduled):
    labels = {"execution_mode": "in_process"}
    before = _sample("infa_dispatch_total", labels)

    with TestClient(app, client=LOOPBACK) as client:
        assert client.post("/internal/campaigns/dispatch", json=DISPATCH_BODY).status_code == 200
        body = client.get("/metrics").text

    assert _sample("infa_dispatch_total", labels) == before + 1
    assert 'infa_dispatch_total{execution_mode="in_process"}' in body


def test_metrics_never_label_by_tenant_or_campaign(scheduled):
    """orgId/campaignId are unbounded: labelling by them would blow up Prometheus memory."""
    with TestClient(app, client=LOOPBACK) as client:
        client.post("/internal/campaigns/dispatch", json=DISPATCH_BODY)
        body = client.get("/metrics").text

    assert "org_m1" not in body
    assert "camp_m1" not in body


def test_progress_events_are_counted_even_when_nothing_is_configured(monkeypatch):
    monkeypatch.setattr(settings, "REDIS_URL", "")
    monkeypatch.setattr(settings, "API_CALLBACK_URL", "")
    labels = {"event": "campaign:progress"}
    before = _sample("infa_progress_events_total", labels)

    asyncio.run(publish_progress_event("camp_m2", "campaign:progress", {"n": 1}, "org_m2"))

    assert _sample("infa_progress_events_total", labels) == before + 1


def test_progress_publish_failures_are_counted_per_channel(monkeypatch):
    # Port 9 (discard) is closed on a dev machine: both channels fail fast.
    monkeypatch.setattr(settings, "REDIS_URL", "redis://127.0.0.1:9/0")
    monkeypatch.setattr(settings, "API_CALLBACK_URL", "http://127.0.0.1:9/api/agents/internal/progress")
    redis_before = _sample("infa_progress_publish_failures_total", {"channel": "redis"})
    api_before = _sample("infa_progress_publish_failures_total", {"channel": "api_callback"})

    asyncio.run(publish_progress_event("camp_m3", "campaign:progress", {}, "org_m3"))

    assert _sample("infa_progress_publish_failures_total", {"channel": "redis"}) == redis_before + 1
    assert _sample("infa_progress_publish_failures_total", {"channel": "api_callback"}) == api_before + 1


def test_api_callback_rejected_by_the_api_counts_as_a_failure(monkeypatch):
    """A 401/500 from the API does not raise in httpx: it must still be counted."""
    import httpx

    async def rejected(self, url, **kwargs):
        return httpx.Response(401, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.AsyncClient, "post", rejected)
    monkeypatch.setattr(settings, "REDIS_URL", "")
    monkeypatch.setattr(settings, "API_CALLBACK_URL", "http://api.test/api/agents/internal/progress")
    labels = {"channel": "api_callback"}
    before = _sample("infa_progress_publish_failures_total", labels)

    asyncio.run(publish_progress_event("camp_m4", "campaign:progress", {}, "org_m4"))

    assert _sample("infa_progress_publish_failures_total", labels) == before + 1


def test_api_callback_success_is_not_counted_as_a_failure(monkeypatch):
    import httpx

    async def accepted(self, url, **kwargs):
        return httpx.Response(200, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.AsyncClient, "post", accepted)
    monkeypatch.setattr(settings, "REDIS_URL", "")
    monkeypatch.setattr(settings, "API_CALLBACK_URL", "http://api.test/api/agents/internal/progress")
    labels = {"channel": "api_callback"}
    before = _sample("infa_progress_publish_failures_total", labels)

    asyncio.run(publish_progress_event("camp_m5", "campaign:progress", {}, "org_m5"))

    assert _sample("infa_progress_publish_failures_total", labels) == before


def test_celery_queue_depth_gauge_reports_and_clears(monkeypatch):
    monkeypatch.setattr(main, "_celery_queue_depth", lambda: 7)
    with TestClient(app, client=LOOPBACK) as client:
        assert 'infa_celery_queue_depth{queue="celery"} 7.0' in client.get("/metrics").text

    monkeypatch.setattr(main, "_celery_queue_depth", lambda: None)
    with TestClient(app, client=LOOPBACK) as client:
        assert "infa_celery_queue_depth{" not in client.get("/metrics").text
