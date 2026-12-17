from __future__ import annotations

import asyncio
import inspect
import time
from typing import Any

from celery import Celery
from celery.signals import task_failure, task_postrun, task_prerun, task_retry
import structlog

from config import settings
from models.enums import AgentStage, JobStatus
from orchestrator.graph import build_agent_graph
from tools import metrics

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

# Task observability. Every log line carries task_id plus the org/campaign/company ids
# (so one campaign can be followed across API and worker logs); the metrics use only the
# task name and outcome, never an id, to keep Prometheus cardinality bounded.
_IDENTITY_KEYS = ("campaign_id", "company_id", "org_id", "mode")
_task_started_at: dict[str, float] = {}


def _short_name(name: str | None) -> str:
    return (name or "unknown").rsplit(".", 1)[-1]


def _identity(task: Any, args: Any, kwargs: Any) -> dict[str, Any]:
    try:
        bound = inspect.signature(task.run).bind_partial(*(args or ()), **(kwargs or {}))
    except (TypeError, ValueError):
        return {}
    return {key: bound.arguments[key] for key in _IDENTITY_KEYS if key in bound.arguments}


@task_prerun.connect
def _on_task_prerun(task_id=None, task=None, args=None, kwargs=None, **_: Any) -> None:
    _task_started_at[task_id] = time.perf_counter()
    logger.info("celery_task_started", task_id=task_id, task=_short_name(task.name), **_identity(task, args, kwargs))


@task_postrun.connect
def _on_task_postrun(task_id=None, task=None, args=None, kwargs=None, state=None, **_: Any) -> None:
    started = _task_started_at.pop(task_id, None)
    duration = None if started is None else time.perf_counter() - started
    outcome = {"SUCCESS": "success", "RETRY": "retry"}.get(state or "", "failure")
    name = _short_name(task.name)
    if duration is not None:
        metrics.CELERY_TASK_DURATION_SECONDS.labels(name, outcome).observe(duration)
    logger.info(
        "celery_task_finished",
        task_id=task_id,
        task=name,
        outcome=outcome,
        duration_seconds=None if duration is None else round(duration, 3),
        **_identity(task, args, kwargs),
    )


@task_failure.connect
def _on_task_failure(sender=None, task_id=None, exception=None, args=None, kwargs=None, **_: Any) -> None:
    name = _short_name(getattr(sender, "name", None))
    metrics.CELERY_TASK_FAILURES_TOTAL.labels(name).inc()
    logger.error(
        "celery_task_failed",
        task_id=task_id,
        task=name,
        error=str(exception),
        **_identity(sender, args, kwargs),
    )


@task_retry.connect
def _on_task_retry(sender=None, request=None, reason=None, **_: Any) -> None:
    name = _short_name(getattr(sender, "name", None) or getattr(request, "task", None))
    metrics.CELERY_TASK_RETRIES_TOTAL.labels(name).inc()
    logger.warning("celery_task_retry", task_id=getattr(request, "id", None), task=name, reason=str(reason))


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
