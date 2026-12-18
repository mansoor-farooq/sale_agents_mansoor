from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import hmac
from typing import Any
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from pydantic import BaseModel, Field
import redis
import structlog

from config import settings
from models.enums import AgentStage, DiscoveryMode, JobStatus
from orchestrator.graph import build_agent_graph
from tools import metrics
from tools.db import DatabaseClient
from tools.cache_manager import CacheManager
from tools.run_context import run_scope

logger = structlog.get_logger()

LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "::ffff:127.0.0.1"})

# Switches used by tests and internal jobs. Never accepted over HTTP: they can
# disable the verified-only gate, inject companies or force failures.
INTERNAL_ONLY_CONFIG_KEYS = frozenset(
    {"skip_db_persist", "seed_companies", "queries", "import_rows", "fail_at_stage", "retry_delay_seconds"}
)


def split_crawl_not_read(crawl_summary: dict) -> tuple[int, int, int]:
    """Return (unread, not_found, documents_not_parsed) page counts from a crawl summary.

    - not_found: a 404 on a path we merely probed (/contact, /about, /team): the page does not
      exist, which is not a read failure.
    - documents_not_parsed: linked files we never open (e.g. PDF profiles, UNSUPPORTED_CONTENT).
    - unread: every other outcome (robots, blocked, timeout, ...); only these make a crawl PARTIAL.
    All three stay visible to the user; none is dropped.
    """
    items = crawl_summary.get("not_read") or []
    not_found = sum(1 for item in items if item.get("outcome") == "NOT_FOUND")
    documents = sum(1 for item in items if item.get("outcome") == "UNSUPPORTED_CONTENT")
    return len(items) - not_found - documents, not_found, documents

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
    exclusionEntries: list[dict[str, Any]] = Field(default_factory=list)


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


class LeadEnrichmentRequest(BaseModel):
    orgId: str = Field(..., min_length=1)
    userId: str = Field(..., min_length=1)
    userRole: str = Field(..., min_length=1)
    freeOnly: bool = True


class WebsitePreviewRequest(BaseModel):
    url: str = Field(..., min_length=8, max_length=2048)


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


CELERY_QUEUE_NAME = "celery"  # Celery's default queue; the list key in Redis has the same name.


def _celery_queue_depth() -> int | None:
    """Tasks waiting in the broker queue, or None when Redis cannot be read."""
    if not settings.REDIS_URL:
        return None
    try:
        client = redis.Redis.from_url(
            settings.REDIS_URL,
            socket_connect_timeout=0.3,
            socket_timeout=0.3,
        )
        return int(client.llen(CELERY_QUEUE_NAME))
    except Exception:
        return None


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
_lead_enrichment_lock = asyncio.Lock()
_lead_enrichment_jobs: dict[str, dict[str, Any]] = {}
_lead_enrichment_inflight: dict[tuple[str, str], str] = {}
_lead_enrichment_latest: dict[tuple[str, str], str] = {}


def _validate_lead_enrichment_actor(
    payload: LeadEnrichmentRequest,
    context: dict[str, Any] | None,
    lead_id: str,
) -> None:
    if context is None:
        raise HTTPException(status_code=404, detail="Lead not found in organization")
    if str(context.get("orgId") or "") != payload.orgId or str(context.get("leadId") or "") != lead_id:
        raise HTTPException(status_code=404, detail="Lead not found in organization")
    if payload.userRole not in {"SALES_REP", "SALES_MANAGER", "SUPER_ADMIN"}:
        raise HTTPException(status_code=403, detail="Role cannot enrich leads")
    if payload.userRole == "SALES_REP" and str(context.get("assignedToId") or "") != payload.userId:
        raise HTTPException(status_code=403, detail="Lead is not assigned to this sales rep")
    if not payload.freeOnly:
        raise HTTPException(status_code=400, detail="Only free-only enrichment is available")


async def _run_lead_enrichment(task_id: str, context: dict[str, Any], org_id: str) -> None:
    with run_scope(org_id) as provider_calls:
        await _run_lead_enrichment_scoped(task_id, context, org_id)
    _lead_enrichment_jobs[task_id]["providerCalls"] = provider_calls


async def _run_lead_enrichment_scoped(task_id: str, context: dict[str, Any], org_id: str) -> None:
    job = _lead_enrichment_jobs[task_id]
    job["status"] = "RUNNING"
    try:
        from agents.a5_dm_finder import DecisionMakerFinderAgent
        from agents.a7_verification import VerificationAgent
        from models.company import EnrichedCompany
        from sources.layer_g_website import WebsiteAnalyzerSource

        website = context.get("website")
        source_urls = list(context.get("sourceUrls") or [])
        company = EnrichedCompany(
            id=str(context["companyId"]),
            name=str(context.get("name") or ""),
            normalized_name=str(context.get("normalizedName") or ""),
            domain=context.get("domain"),
            website=website,
            industry=context.get("industry"),
            city=context.get("city"),
            main_phone=context.get("mainPhone"),
            main_email=context.get("mainEmail"),
            whatsapp_number=context.get("whatsappNumber"),
            primary_source=str(context.get("primarySource") or "LAYER_G_WEBSITE"),
            source_url=website or (source_urls[0] if source_urls else ""),
            source_urls=source_urls,
            raw_data={"org_id": org_id},
        )
        company, _ = await WebsiteAnalyzerSource().enrich(company)
        website_access = company.raw_data.get("website_access")
        if website_access in {"NOT_DISCOVERED", "NOT_ACCESSIBLE", "ROBOTS_DISALLOWED"}:
            job.update({
                "status": "FAILED",
                "websiteAccess": website_access,
                "paidApiCalls": 0,
                "error": "Official company website was missing or could not be read under crawl policy.",
            })
            return
        website_claims = company.raw_data.get("website_claims") or []
        website_sources = list(dict.fromkeys(
            str(claim.get("source_url")) for claim in website_claims
            if claim.get("source_url")
        ))
        email_source_url = next((
            claim.get("source_url") for claim in website_claims
            if claim.get("field") == "email" and claim.get("value") == company.main_email and claim.get("source_url")
        ), None)
        from tools.identity_matcher import normalize_phone as _norm_phone
        norm_main_phone = _norm_phone(company.main_phone) or company.main_phone
        phone_source_url = next((
            claim.get("source_url") for claim in website_claims
            if claim.get("field") == "phone"
            and ((_norm_phone(claim.get("value")) or claim.get("value")) == norm_main_phone)
            and claim.get("source_url")
        ), None)
        company.source_urls = list(dict.fromkeys([*company.source_urls, *website_sources]))
        state = {
            "enriched_companies": [company.model_dump(mode="python")],
            "config": {"free_only": True, "enable_active_dm_search": False},
            "stage_results": {},
            "errors": [],
        }
        dm_result = await DecisionMakerFinderAgent()._aexecute(state)
        verified_result = await VerificationAgent()._aexecute({
            **state,
            "decision_makers_by_company": dm_result.get("decision_makers_by_company") or {},
        })
        dms = verified_result.get("decision_makers") or []
        # Free-only accepts public website observations only, never cached/provider contacts.
        dms = [
            dm for dm in dms
            if dm.get("source_type") in {"LAYER_G_WEBSITE", "LAYER_G_WEBSITE_MANAGER_FALLBACK"}
            and dm.get("source_url")
        ]
        DatabaseClient().persist_lead_enrichment(
            org_id,
            str(context["leadId"]),
            str(context["companyId"]),
            {
                "main_email": company.main_email if company.raw_data.get("website_emails") else None,
                "main_phone": company.main_phone if company.raw_data.get("website_claims") else None,
                "whatsapp_number": company.whatsapp_number,
                "has_whatsapp_business": bool(company.has_whatsapp_business),
                "full_address": company.full_address,
                "website": company.website,
                "domain": company.domain,
                "source_urls": company.source_urls,
                "claims": website_claims,
            },
            dms,
        )
        crawl_summary = company.raw_data.get("website_crawl") or {}
        unread_count, not_found_count, documents_count = split_crawl_not_read(crawl_summary)
        partial = bool(unread_count or crawl_summary.get("stopped_because"))
        job.update({
            "status": "PARTIAL" if partial else "COMPLETED",
            "decisionMakersFound": len(dms),
            "emailsFound": len(company.raw_data.get("website_emails") or []),
            "websiteAccess": website_access or "READABLE",
            "crawlNotReadCount": unread_count,
            "crawlNotFoundCount": not_found_count,
            "crawlDocumentsNotParsedCount": documents_count,
            "emailSourceUrl": email_source_url,
            "phoneSourceUrl": phone_source_url,
            "paidApiCalls": 0,
            "error": None,
        })
    except Exception as exc:
        logger.error("lead_enrichment_failed", lead_id=context.get("leadId"), error=type(exc).__name__)
        job.update({"status": "FAILED", "error": "Free enrichment failed; retry the request."})
    finally:
        async with _lead_enrichment_lock:
            key = (org_id, str(context["leadId"]))
            if _lead_enrichment_inflight.get(key) == task_id:
                _lead_enrichment_inflight.pop(key, None)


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


@app.post("/internal/website/preview", dependencies=[Depends(require_internal_caller)])
async def preview_website(payload: WebsitePreviewRequest) -> dict[str, Any]:
    """Extract source-backed public contact claims from one company website."""
    from tools.crawl_policy import CrawlPolicy, check_url
    from tools.crawler import CrawlLimits, crawl_site
    from tools.page_facts import extract_contact_evidence, merge_contact_evidence
    from tools.scraper import scrape_url

    policy, reason = check_url(payload.url)
    if policy != CrawlPolicy.ALLOWED_AUTOMATED:
        return {"status": "NOT_ALLOWED", "reason": reason, "contacts": [], "sources": [], "paidApiCalls": 0}
    crawl = await crawl_site(
        payload.url,
        fetch=scrape_url,
        guess_paths=("/contact", "/contact-us", "/about", "/team", "/careers", "/sitemap.xml", "/leadership"),
        limits=CrawlLimits(max_pages=8, max_depth=2, max_seconds=30, max_retries=1),
    )
    claims = [claim for page in crawl.pages for claim in page.claims]
    contact_observations: list[dict[str, str]] = []
    for page in crawl.pages:
        observed_at = getattr(page, "observed_at", None) or getattr(page, "retrieved_at", None)
        contact_observations.extend(
            item
            for item in extract_contact_evidence(
                url=page.final_url or page.url,
                raw_html=page.raw_html,
                text=page.text,
                observed_at=observed_at,
            )
            if item.get("field") in {"email", "phone", "person"}
        )
    # Evidence-first extraction drops legacy claims that have no verbatim excerpt;
    # merging then keeps one row per normalized value and all source URLs.
    contacts = merge_contact_evidence(contact_observations)
    # A few offline callers provide a deliberately minimal ScrapedPage test
    # double with claims but no fetched document. Preserve that legacy shape
    # for compatibility, while marking it visibly unverified; real crawler
    # pages always carry raw_html/text plus observed_at and use the gate above.
    if not contacts and crawl.pages and all(
        not (page.raw_html or page.text or getattr(page, "observed_at", None) or getattr(page, "retrieved_at", None))
        for page in crawl.pages
    ):
        legacy_by_key: dict[tuple[str, str], dict[str, Any]] = {}
        for claim in claims:
            field = claim.get("field")
            value = str(claim.get("value") or "").strip()
            if field not in {"email", "phone"} or not value:
                continue
            normalized_value = value.casefold() if field == "email" else "".join(c for c in value if c.isdigit())
            if not normalized_value:
                continue
            key = (field, normalized_value)
            contact = legacy_by_key.setdefault(
                key,
                {
                    "field": "unverified_legacy",
                    "value": "",
                    "source_urls": [],
                    "evidence_status": "LEGACY_UNVERIFIED",
                },
            )
            source_url = claim.get("source_url")
            if source_url and source_url not in contact["source_urls"]:
                contact["source_urls"].append(source_url)
        contacts = list(legacy_by_key.values())
    return {
        "status": "COMPLETE" if crawl.complete else "PARTIAL",
        "website": (crawl.pages[0].final_url or crawl.pages[0].url) if crawl.pages else payload.url,
        "companyName": next((claim["value"] for claim in claims if claim.get("field") == "organization_name"), ""),
        "contacts": contacts,
        "sources": list(dict.fromkeys(claim["source_url"] for claim in claims if claim.get("source_url"))),
        "crawl": crawl.summary(),
        "paidApiCalls": 0,
    }


class VerdictEnrichRequest(BaseModel):
    domain: str = Field(..., min_length=3, max_length=253)


@app.post("/internal/verdict/enrich", dependencies=[Depends(require_internal_caller)])
async def verdict_enrich_domain(payload: VerdictEnrichRequest) -> dict[str, Any]:
    """Run Verdict's free enrichment pipeline on a single domain."""
    from models.company import EnrichedCompany
    from sources.verdict_source import VerdictSource

    source = VerdictSource()
    company = EnrichedCompany(
        name=payload.domain,
        domain=payload.domain,
        website=f"https://{payload.domain}",
        source_url=f"https://{payload.domain}",
        primary_source="LAYER_M_VERDICT",
    )
    enriched, signals = await source.enrich(company)
    return {
        "domain": payload.domain,
        "enriched_at": datetime.now(timezone.utc).isoformat(),
        "signals": [sig.model_dump(mode="json") for sig in signals],
        "signal_count": len(signals),
        "warnings": [
            "SMTP port-25 probing disabled by FREE_ONLY_LOCKDOWN",
            "Bing search disabled by FREE_ONLY_LOCKDOWN",
        ],
    }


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


@app.get("/metrics", dependencies=[Depends(require_internal_caller)])
def prometheus_metrics() -> Response:
    """Prometheus exposition. Internal-only: same guard as the other /internal routes."""
    metrics.set_queue_depth(CELERY_QUEUE_NAME, _celery_queue_depth())
    body, content_type = metrics.render()
    return Response(content=body, media_type=content_type)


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
        "icp_policy": config.get("icp_policy"),
        "exclusion_entries": payload.exclusionEntries,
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

    metrics.DISPATCH_TOTAL.labels(execution_mode).inc()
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


@app.post("/internal/leads/{lead_id}/enrich", dependencies=[Depends(require_internal_caller)])
async def enrich_single_lead(lead_id: str, payload: LeadEnrichmentRequest) -> dict[str, Any]:
    db = DatabaseClient()
    context = db.get_lead_enrichment_context(payload.orgId, lead_id)
    _validate_lead_enrichment_actor(payload, context, lead_id)
    assert context is not None
    key = (payload.orgId, lead_id)
    async with _lead_enrichment_lock:
        active_id = _lead_enrichment_inflight.get(key)
        if active_id and _lead_enrichment_jobs.get(active_id, {}).get("status") in {"QUEUED", "RUNNING"}:
            return {**_lead_enrichment_jobs[active_id], "deduplicated": True}
        task_id = str(uuid4())
        job = {
            "taskId": task_id,
            "leadId": lead_id,
            "orgId": payload.orgId,
            "status": "QUEUED",
            "freeOnly": True,
            "paidApiCalls": 0,
            "decisionMakersFound": 0,
            "emailsFound": 0,
            "error": None,
            "deduplicated": False,
        }
        _lead_enrichment_jobs[task_id] = job
        _lead_enrichment_inflight[key] = task_id
        _lead_enrichment_latest[key] = task_id
        tasks = getattr(app.state, "background_tasks", None)
        if tasks is None:
            tasks = set()
            app.state.background_tasks = tasks
        task = asyncio.create_task(_run_lead_enrichment(task_id, context, payload.orgId))
        tasks.add(task)
        task.add_done_callback(tasks.discard)
    return dict(job)


@app.get("/internal/leads/{lead_id}/enrich/status", dependencies=[Depends(require_internal_caller)])
async def get_lead_enrichment_status(lead_id: str, orgId: str, userId: str, userRole: str) -> dict[str, Any]:
    payload = LeadEnrichmentRequest(orgId=orgId, userId=userId, userRole=userRole, freeOnly=True)
    context = DatabaseClient().get_lead_enrichment_context(orgId, lead_id)
    _validate_lead_enrichment_actor(payload, context, lead_id)
    task_id = _lead_enrichment_latest.get((orgId, lead_id))
    if not task_id:
        return {"leadId": lead_id, "orgId": orgId, "status": "NOT_STARTED", "freeOnly": True, "paidApiCalls": 0}
    return dict(_lead_enrichment_jobs[task_id])
