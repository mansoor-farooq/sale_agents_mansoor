from fastapi.testclient import TestClient
import pytest

from config import settings
import main
from main import app
from models.enums import AgentStage, DiscoveryMode, JobStatus
from orchestrator.graph import build_agent_graph


def test_health_endpoint():
    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["redis_configured"] is True
    assert payload["agent_graph_ready"] is True


LOOPBACK = ("127.0.0.1", 50000)
DISPATCH_BODY = {
    "campaignId": "camp_123",
    "orgId": "org_456",
    "mode": DiscoveryMode.INDUSTRY_DISCOVERY.value,
    "config": {"city": "Karachi"},
}


@pytest.fixture
def scheduled(monkeypatch):
    """Capture dispatched pipeline state instead of running it."""
    states: list[dict] = []
    monkeypatch.setattr(main, "_schedule_in_process", lambda state: states.append(state) or "task-1")
    return states


def test_dispatch_campaign_stub(scheduled):
    with TestClient(app, client=LOOPBACK) as client:
        response = client.post("/internal/campaigns/dispatch", json=DISPATCH_BODY)

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "queued"
    assert payload["campaignId"] == "camp_123"
    assert payload["orgId"] == "org_456"
    assert payload["mode"] == DiscoveryMode.INDUSTRY_DISCOVERY.value
    assert payload["taskId"]


@pytest.mark.parametrize(
    "path,body",
    [
        ("/internal/campaigns/dispatch", DISPATCH_BODY),
        ("/internal/companies/abc/research", {"orgId": "org_456"}),
        ("/internal/cache/clear", {}),
    ],
)
def test_internal_routes_reject_remote_callers_without_a_secret(scheduled, path, body):
    with TestClient(app, client=("203.0.113.9", 50000)) as client:
        assert client.post(path, json=body).status_code == 401
    assert scheduled == []


def test_configured_secret_is_required_even_from_loopback(scheduled, monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_AGENT_SECRET", "test-only-value")
    with TestClient(app, client=LOOPBACK) as client:
        url = "/internal/campaigns/dispatch"
        assert client.post(url, json=DISPATCH_BODY).status_code == 401
        assert client.post(url, json=DISPATCH_BODY, headers={"x-internal-secret": "wrong"}).status_code == 401
        accepted = client.post(url, json=DISPATCH_BODY, headers={"x-internal-secret": "test-only-value"})
    assert accepted.status_code == 200
    assert len(scheduled) == 1


def test_dispatch_drops_internal_only_config(scheduled):
    config = {"city": "Karachi", **{key: True for key in main.INTERNAL_ONLY_CONFIG_KEYS}}
    with TestClient(app, client=LOOPBACK) as client:
        client.post("/internal/campaigns/dispatch", json={**DISPATCH_BODY, "config": config})

    assert scheduled[0]["config"] == {"city": "Karachi"}


def test_build_agent_graph_happy_path():
    graph = build_agent_graph()
    result = graph.invoke(
        {
            "campaign_id": "camp_1",
            "org_id": "org_1",
            "mode": DiscoveryMode.GEOGRAPHIC.value,
            "config": {"skip_db_persist": True},
            "stage_results": {},
            "errors": [],
            "should_fail": False,
        }
    )

    assert result["status"] == JobStatus.COMPLETED.value
    assert result["current_stage"] == AgentStage.COMPLETED.value
    assert result["errors"] == []
    assert "discovery" in result["stage_results"]
    assert "sales_intel" in result["stage_results"]
    assert "save_result" in result["stage_results"]


def test_build_agent_graph_failure_preserves_partial_results():
    graph = build_agent_graph()
    result = graph.invoke(
        {
            "campaign_id": "camp_2",
            "org_id": "org_1",
            "mode": DiscoveryMode.GEOGRAPHIC.value,
            "config": {"fail_at_stage": "research", "retry_delay_seconds": 0.0, "skip_db_persist": True},
            "stage_results": {},
            "errors": [],
            "should_fail": False,
        }
    )

    assert result["status"] == JobStatus.FAILED_REVIEW_REQUIRED.value
    assert result["current_stage"] == AgentStage.RESEARCH.value
    assert len(result["errors"]) == 1
    assert result["errors"][0]["stage"] == AgentStage.RESEARCH.value
    assert result["errors"][0]["attempts"] == 3
    assert "discovery" in result["stage_results"]
    assert "identity_resolve" in result["stage_results"]
    assert "handle_failure" in result["stage_results"]
    assert "save_result" not in result["stage_results"]


@pytest.fixture(autouse=True)
def responding_search_backend(monkeypatch):
    """Health checks use a responding empty search backend, not a provider outage."""
    from sources.layer_e_search import SearchEngineSource
    from tools.run_context import ProviderStatus, record_call

    async def empty_response(self, query, num=10, country_code=None):
        record_call("health_search", "search", ProviderStatus.EMPTY)
        return []

    monkeypatch.setattr(SearchEngineSource, "search", empty_response)


def test_dispatch_accepts_nullable_exclusion_reason_and_preserves_entry(scheduled):
    exclusion_entries = [{
        "entryType": "DOMAIN",
        "value": "example.test",
        "reason": None,
    }]
    with TestClient(app, client=LOOPBACK) as client:
        response = client.post(
            "/internal/campaigns/dispatch",
            json={**DISPATCH_BODY, "exclusionEntries": exclusion_entries},
        )

    assert response.status_code == 200
    assert scheduled[0]["exclusion_entries"] == exclusion_entries


def test_lead_enrichment_start_and_status_reject_remote_callers_without_secret(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_AGENT_SECRET", "")
    query = "orgId=00000000-0000-0000-0000-000000000001&userId=rep-1&userRole=SALES_REP"
    body = {"orgId": "00000000-0000-0000-0000-000000000001", "userId": "rep-1", "userRole": "SALES_REP", "freeOnly": True}
    with TestClient(app, client=("203.0.113.9", 50000)) as client:
        assert client.post("/internal/leads/00000000-0000-0000-0000-000000000002/enrich", json=body).status_code == 401
        assert client.get(f"/internal/leads/00000000-0000-0000-0000-000000000002/enrich/status?{query}").status_code == 401


def test_lead_enrichment_checks_rep_assignment_on_start_and_status(monkeypatch):
    from tools.db import DatabaseClient

    monkeypatch.setattr(settings, "INTERNAL_AGENT_SECRET", "")
    monkeypatch.setattr(
        DatabaseClient,
        "get_lead_enrichment_context",
        lambda _self, org, lead: {"leadId": lead, "orgId": org, "assignedToId": "rep-other"},
    )
    body = {"orgId": "00000000-0000-0000-0000-000000000001", "userId": "rep-1", "userRole": "SALES_REP", "freeOnly": True}
    query = "orgId=00000000-0000-0000-0000-000000000001&userId=rep-1&userRole=SALES_REP"
    with TestClient(app, client=LOOPBACK) as client:
        start = client.post("/internal/leads/00000000-0000-0000-0000-000000000002/enrich", json=body)
        status = client.get(f"/internal/leads/00000000-0000-0000-0000-000000000002/enrich/status?{query}")
    assert start.status_code == 403
    assert status.status_code == 403


def test_lead_enrichment_deduplicates_concurrent_same_lead_jobs(monkeypatch):
    import asyncio

    from tools.db import DatabaseClient

    monkeypatch.setattr(settings, "INTERNAL_AGENT_SECRET", "")
    monkeypatch.setattr(
        DatabaseClient,
        "get_lead_enrichment_context",
        lambda _self, org, lead: {
            "leadId": lead,
            "orgId": org,
            "companyId": "00000000-0000-0000-0000-000000000003",
            "assignedToId": "rep-1",
        },
    )

    async def hold_job(*_args):
        await asyncio.sleep(5)

    monkeypatch.setattr(main, "_run_lead_enrichment", hold_job)
    main._lead_enrichment_jobs.clear()
    main._lead_enrichment_inflight.clear()
    main._lead_enrichment_latest.clear()
    body = {"orgId": "00000000-0000-0000-0000-000000000001", "userId": "rep-1", "userRole": "SALES_REP", "freeOnly": True}
    path = "/internal/leads/00000000-0000-0000-0000-000000000002/enrich"
    try:
        with TestClient(app, client=LOOPBACK) as client:
            first = client.post(path, json=body).json()
            second = client.post(path, json=body).json()
        assert first["taskId"] == second["taskId"]
        assert first["freeOnly"] is True
        assert second["deduplicated"] is True
    finally:
        main._lead_enrichment_jobs.clear()
        main._lead_enrichment_inflight.clear()
        main._lead_enrichment_latest.clear()


def test_dispatch_carries_confirmed_icp_policy_into_agent_state(scheduled):
    policy = {
        "id": "saved-icp-1",
        "version": 1765324800123,
        "confirmed": True,
        "industries": ["FMCG"],
        "cities": ["Karachi"],
        "business_types": ["Distributor"],
        "target_services": ["WMS"],
        "operational_terms": ["distribution network"],
    }
    body = {**DISPATCH_BODY, "config": {"icp_policy": policy}}

    with TestClient(app, client=LOOPBACK) as client:
        response = client.post("/internal/campaigns/dispatch", json=body)

    assert response.status_code == 200
    assert scheduled[0]["config"]["icp_policy"] == policy
    assert scheduled[0]["icp_policy"] == policy
