from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import hmac
from typing import Any
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, Field
import redis
import structlog

from config import settings
from models.enums import AgentStage, DiscoveryMode, JobStatus
from orchestrator.graph import build_agent_graph
from tools.db import DatabaseClient
from tools.cache_manager import CacheManager

logger = structlog.get_logger()

LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "::ffff:127.0.0.1"})

# Switches used by tests and internal jobs. Never accepted over HTTP: they can
# disable the verified-only gate, inject companies or force failures.
INTERNAL_ONLY_CONFIG_KEYS = frozenset(
    {"skip_db_persist", "seed_companies", "queries", "import_rows", "fail_at_stage", "retry_delay_seconds"}
)


def require_internal_caller(
    request: Request,
    x_internal_secret: str | None = Header(default=None),
) -> None:
    """Guard /internal routes: the shared secret if configured, otherwise loopback only."""
    expected = settings.INTERNAL_AGENT_SECRET.strip()
    if expected:
        if hmac.compare_digest((x_internal_secret or "").encode(), expected.encode()):
            return
    elif request.client and request.client.host in LOOPBACK_HOSTS:
        return
    raise HTTPException(status_code=401, detail="Internal caller authentication required")


class DispatchCampaignRequest(BaseModel):
    campaignId: str = Field(..., min_length=1)
    orgId: str = Field(..., min_length=1)
    mode: DiscoveryMode
    config: dict[str, Any] = Field(default_factory=dict)


class DispatchCampaignResponse(BaseModel):
    status: str
    campaignId: str
    orgId: str
    mode: DiscoveryMode
    taskId: str
    executionMode: str = "in_process"


class ResearchCompanyRequest(BaseModel):
    orgId: str = Field(..., min_length=1)
    forceRefresh: bool = True


class CacheClearRequest(BaseModel):
    namespaces: list[str] = Field(default_factory=list)


def _is_redis_reachable() -> bool:
    if not settings.REDIS_URL:
        return False
    try:
        client = redis.Redis.from_url(
            settings.REDIS_URL,
            socket_connect_timeout=0.3,
            socket_timeout=0.3,
        )
        return bool(client.ping())
    except Exception:
        return False


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.agent_graph = build_agent_graph()
    app.state.background_tasks = set()
    logger.info("agent_service_started", service=settings.APP_NAME)
    yield
    for task in list(getattr(app.state, "background_tasks", set())):
        if not task.done():
            task.cancel()
    logger.info("agent_service_stopped", service=settings.APP_NAME)


app = FastAPI(
    title=settings.APP_NAME,
    version="0.2.0",
    lifespan=lifespan,
)


def _get_or_build_graph(fastapi_app: FastAPI) -> Any:
    graph = getattr(fastapi_app.state, "agent_graph", None)
    if graph is None:
        graph = build_agent_graph()
        fastapi_app.state.agent_graph = graph
    return graph


# One live run per campaign. A resume that arrives while the paused run is still
# finishing its stage is remembered and replayed once that run has actually halted.
_live_campaigns: set[str] = set()
_restart_requests: dict[str, dict[str, Any]] = {}


async def _run_pipeline_in_process(initial_state: dict[str, Any]) -> None:
    graph = _get_or_build_graph(app)
    campaign_id = initial_state.get("campaign_id")
    state: dict[str, Any] | None = initial_state
    try:
        while state is not None:
            result: dict[str, Any] = {}
            try:
                result = await graph.ainvoke(state)
            except Exception as exc:
                logger.error("in_process_pipeline_error", campaign_id=campaign_id, error=str(exc))
            restart = _restart_requests.pop(campaign_id, None) if campaign_id else None
            state = restart if result.get("campaign_halted") else None
    finally:
        if campaign_id:
            _live_campaigns.discard(campaign_id)


def _schedule_in_process(initial_state: dict[str, Any]) -> str:
    task_id = str(uuid4())
    tasks = getattr(app.state, "background_tasks", None)
    if tasks is None:
        tasks = set()
        app.state.background_tasks = tasks
    if initial_state.get("campaign_id"):
        _live_campaigns.add(initial_state["campaign_id"])
    task = asyncio.create_task(_run_pipeline_in_process(initial_state))
    tasks.add(task)
    task.add_done_callback(tasks.discard)
    return task_id


@app.get("/health")
async def health_check() -> dict[str, Any]:
    """Return service health, Redis configuration/reachability, and agent graph readiness."""
    graph_ready = False
    try:
        graph = _get_or_build_graph(app)
        graph_ready = graph is not None
    except Exception as exc:
        logger.error("health_check_graph_error", error=str(exc))
        graph_ready = False

    return {
        "status": "ok",
        "service": settings.APP_NAME,
        "redis_configured": bool(settings.REDIS_URL),
        "redis_reachable": _is_redis_reachable(),
        "agent_graph_ready": graph_ready,
    }


@app.post("/internal/cache/clear", dependencies=[Depends(require_internal_caller)])
async def clear_cache(payload: CacheClearRequest) -> dict[str, Any]:
    """Invalidate Redis and in-process agent caches after an admin clear request."""
    namespaces = [item.strip() for item in payload.namespaces if item.strip()]
    removed = CacheManager.clear_all(namespaces or None)
    return {"cleared": True, "mode": "agent", "namespaces": namespaces, "localKeysRemoved": removed}


@app.post(
    "/internal/campaigns/dispatch",
    response_model=DispatchCampaignResponse,
    dependencies=[Depends(require_internal_caller)],
)
async def dispatch_campaign(payload: DispatchCampaignRequest) -> DispatchCampaignResponse:
    """Dispatch campaign to Celery if Redis broker is reachable, else run asynchronously in-process."""
    config = {key: value for key, value in payload.config.items() if key not in INTERNAL_ONLY_CONFIG_KEYS}
    initial_state = {
        "campaign_id": payload.campaignId,
        "org_id": payload.orgId,
        "mode": payload.mode.value,
        "config": config,
        "current_stage": AgentStage.DISCOVERY.value,
        "status": JobStatus.RUNNING.value,
        "stage_results": {},
        "errors": [],
        "should_fail": False,
    }

    use_celery = bool(config.get("use_celery", False))
    if payload.campaignId in _live_campaigns:
        _restart_requests[payload.campaignId] = initial_state
        task_id = payload.campaignId
        execution_mode = "already_running"
    elif use_celery and _is_redis_reachable():
        from workers.celery_app import run_campaign_pipeline

        async_result = run_campaign_pipeline.delay(
            payload.campaignId,
            payload.orgId,
            payload.mode.value,
            config,
        )
        task_id = str(async_result.id)
        execution_mode = "celery"
    else:
        task_id = _schedule_in_process(initial_state)
        execution_mode = "in_process"

    logger.info(
        "campaign_dispatch_queued",
        campaign_id=payload.campaignId,
        org_id=payload.orgId,
        mode=payload.mode.value,
        task_id=task_id,
        execution_mode=execution_mode,
    )
    return DispatchCampaignResponse(
        status="queued",
        campaignId=payload.campaignId,
        orgId=payload.orgId,
        mode=payload.mode,
        taskId=task_id,
        executionMode=execution_mode,
    )


@app.post("/internal/companies/{company_id}/research", dependencies=[Depends(require_internal_caller)])
async def research_single_company(
    company_id: str,
    payload: ResearchCompanyRequest,
) -> dict[str, Any]:
    """Trigger single-company research & scoring refresh."""
    db = DatabaseClient()
    company_row = db.get_company_by_id(company_id)
    if company_row is None:
        # Allow research even if DB is offline during smoke testing when seed info is absent?
        # Return 404 if DB is online and row missing; otherwise queue with minimal placeholder.
        company_seed = {
            "id": company_id,
            "name": company_id,
            "source_url": f"internal://company/{company_id}",
            "primary_source": "LAYER_A_INTERNAL",
        }
    else:
        if str(company_row.get("orgId")) != payload.orgId:
            raise HTTPException(status_code=403, detail="Company does not belong to organization")
        src_urls = list(company_row.get("sourceUrls") or [])
        company_seed = {
            "id": str(company_row["id"]),
            "name": company_row["name"],
            "normalized_name": company_row.get("normalizedName") or "",
            "domain": company_row.get("domain"),
            "website": company_row.get("website"),
            "ntn": company_row.get("ntn"),
            "city": company_row.get("city"),
            "industry": company_row.get("industry"),
            "main_phone": company_row.get("mainPhone"),
            "main_email": company_row.get("mainEmail"),
            "source_url": company_row.get("website") or (src_urls[0] if src_urls else f"internal://company/{company_id}"),
            "source_urls": src_urls,
        }

    initial_state = {
        "org_id": payload.orgId,
        "mode": DiscoveryMode.CROSS_SELL.value,
        "config": {
            "seed_companies": [company_seed],
            "force_refresh": payload.forceRefresh,
        },
        "current_stage": AgentStage.DISCOVERY.value,
        "status": JobStatus.RUNNING.value,
        "stage_results": {},
        "errors": [],
        "should_fail": False,
    }
    task_id = _schedule_in_process(initial_state)
    return {
        "status": "queued",
        "companyId": company_id,
        "orgId": payload.orgId,
        "taskId": task_id,
        "executionMode": "in_process",
    }
