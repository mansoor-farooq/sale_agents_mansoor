from __future__ import annotations

import asyncio
from typing import Any

from celery import Celery
import structlog

from config import settings
from models.enums import AgentStage, JobStatus
from orchestrator.graph import build_agent_graph

logger = structlog.get_logger()

celery_app = Celery(
    "infa_agent_worker",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL,
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
)


@celery_app.task(name="workers.celery_app.run_campaign_pipeline")
def run_campaign_pipeline(
    campaign_id: str,
    org_id: str,
    mode: str,
    config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute the multi-agent campaign pipeline for a queued campaign."""
    logger.info(
        "celery_campaign_pipeline_started",
        campaign_id=campaign_id,
        org_id=org_id,
        mode=mode,
    )
    graph = build_agent_graph()
    initial_state = {
        "campaign_id": campaign_id,
        "org_id": org_id,
        "mode": mode,
        "config": config or {},
        "current_stage": AgentStage.DISCOVERY.value,
        "status": JobStatus.RUNNING.value,
        "stage_results": {},
        "errors": [],
        "should_fail": False,
    }
    final_state = asyncio.run(graph.ainvoke(initial_state))
    return {
        "campaign_id": campaign_id,
        "org_id": org_id,
        "status": final_state.get("status"),
        "current_stage": final_state.get("current_stage"),
        "leads_count": len(final_state.get("scored_leads") or []),
        "errors": final_state.get("errors", []),
    }


@celery_app.task(name="workers.celery_app.run_company_research")
def run_company_research(
    company_id: str,
    org_id: str,
    company_payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute single-company research & scoring refresh."""
    graph = build_agent_graph()
    seed = company_payload or {"id": company_id, "name": company_id, "source_url": f"internal://company/{company_id}"}
    initial_state = {
        "org_id": org_id,
        "mode": "CROSS_SELL",
        "config": {"seed_companies": [seed], "force_refresh": True},
        "current_stage": AgentStage.DISCOVERY.value,
        "status": JobStatus.RUNNING.value,
        "stage_results": {},
        "errors": [],
        "should_fail": False,
    }
    final_state = asyncio.run(graph.ainvoke(initial_state))
    return {
        "company_id": company_id,
        "org_id": org_id,
        "status": final_state.get("status"),
        "leads_count": len(final_state.get("scored_leads") or []),
        "errors": final_state.get("errors", []),
    }
