from fastapi.testclient import TestClient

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


def test_dispatch_campaign_stub():
    with TestClient(app) as client:
        response = client.post(
            "/internal/campaigns/dispatch",
            json={
                "campaignId": "camp_123",
                "orgId": "org_456",
                "mode": DiscoveryMode.INDUSTRY_DISCOVERY.value,
                "config": {"city": "Karachi", "skip_db_persist": True},
            },
        )

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "queued"
    assert payload["campaignId"] == "camp_123"
    assert payload["orgId"] == "org_456"
    assert payload["mode"] == DiscoveryMode.INDUSTRY_DISCOVERY.value
    assert payload["taskId"]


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
