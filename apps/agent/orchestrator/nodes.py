from __future__ import annotations

from datetime import datetime, timezone
import json
from typing import Any

import httpx
import redis
import structlog

from agents.a1_discovery import DiscoveryAgent
from agents.a2_identity import IdentityResolutionAgent
from agents.a3_research import CompanyResearchAgent
from agents.a4_opportunity import ServiceOpportunityAgent
from agents.a5_dm_finder import DecisionMakerFinderAgent
from agents.a6_enrichment import ContactEnrichmentAgent
from agents.a7_verification import VerificationAgent
from agents.a8_scorer import LeadScoringAgent
from agents.a9_sales_intel import SalesIntelligenceAgent
from agents.base import BaseAgent
from config import settings
from models.enums import AgentStage, JobStatus, LeadCategory
from orchestrator.state import AgentState
from tools.db import DatabaseClient

logger = structlog.get_logger()


async def publish_progress_event(
    campaign_id: str | None,
    event: str,
    data: dict[str, Any],
    org_id: str | None = None,
) -> None:
    """Publish progress to Redis pub/sub (when reachable) and NestJS internal callback."""
    if not campaign_id:
        return

    if settings.REDIS_URL:
        try:
            client = redis.Redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=0.3,
                socket_timeout=0.3,
            )
            client.publish(
                f"campaign:{campaign_id}:progress",
                json.dumps({"event": event, "campaignId": campaign_id, "orgId": org_id, "data": data}, default=str),
            )
        except Exception:
            pass

    callback_url = (settings.API_CALLBACK_URL or "").strip()
    if callback_url:
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if settings.INTERNAL_AGENT_SECRET.strip():
            headers["x-internal-secret"] = settings.INTERNAL_AGENT_SECRET.strip()
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                await client.post(
                    callback_url,
                    headers=headers,
                    json={"event": event, "campaignId": campaign_id, "orgId": org_id, "data": data},
                )
        except Exception as exc:
            logger.debug("api_callback_skipped", campaign_id=campaign_id, error=str(exc))


def _ensure_org_context(state: AgentState, db: DatabaseClient) -> dict[str, Any]:
    if (state.get("config") or {}).get("skip_db_persist"):
        return {}
    org_id = state.get("org_id") or ""
    updates: dict[str, Any] = {}
    if org_id and not state.get("service_configs"):
        svcs = db.get_active_service_configs(org_id)
        if svcs:
            updates["service_configs"] = svcs
    if org_id and not state.get("source_configs"):
        srcs = db.get_active_source_configs(org_id)
        if srcs:
            updates["source_configs"] = srcs
    if org_id and not state.get("scoring_config"):
        updates["scoring_config"] = db.get_scoring_config(org_id)
    if org_id and state.get("campaign_id") and not state.get("batch_id"):
        batch_id = db.ensure_job_batch(org_id, state["campaign_id"])
        if batch_id:
            updates["batch_id"] = batch_id
    return updates


async def _run_agent_node(agent: BaseAgent, state: AgentState) -> dict[str, Any]:
    db = DatabaseClient()
    if state.get("campaign_halted"):
        return {"should_fail": True, "campaign_halted": True}

    campaign_id = state.get("campaign_id")
    if campaign_id and not (state.get("config") or {}).get("skip_db_persist"):
        live_status = db.get_campaign_status(campaign_id)
        if live_status in ("PAUSED", "CANCELLED"):
            logger.info("campaign_halted_cooperatively", campaign_id=campaign_id, status=live_status)
            return {
                "current_stage": agent.stage.value,
                "status": live_status,
                "should_fail": True,
                "campaign_halted": True,
            }

    context_updates = _ensure_org_context(state, db)
    merged_state: dict[str, Any] = {**state, **context_updates}

    config = merged_state.get("config") or {}
    if config.get("retry_delay_seconds") is not None:
        agent.retry_delay_seconds = float(config["retry_delay_seconds"])

    # Support deterministic stage failure injection for testing Rule 3 retries
    if config.get("fail_at_stage") == agent.name:
        original_aexecute = agent._aexecute

        async def _failing_execute(_state: dict[str, Any]) -> dict[str, Any]:
            raise RuntimeError(f"Simulated transient failure at stage {agent.name}")

        agent._aexecute = _failing_execute  # type: ignore[method-assign]
        try:
            result = await agent.arun(merged_state)
        finally:
            agent._aexecute = original_aexecute  # type: ignore[method-assign]
    else:
        result = await agent.arun(merged_state)

    combined = {**context_updates, **result}
    if result.get("should_fail"):
        combined["current_stage"] = agent.stage.value

    if campaign_id and not config.get("skip_db_persist"):
        raw_companies = list(combined.get("raw_companies") or merged_state.get("raw_companies") or [])
        enriched_companies = list(combined.get("enriched_companies") or merged_state.get("enriched_companies") or [])
        scored_leads = list(combined.get("scored_leads") or merged_state.get("scored_leads") or [])
        errors = list(combined.get("errors") or merged_state.get("errors") or [])
        db.update_campaign_counts(
            campaign_id=campaign_id,
            discovered=len(raw_companies),
            researched=len(enriched_companies),
            qualified=len(scored_leads),
            failed=len(errors),
        )
        if agent.name == "discovery":
            db.update_job_batch_total(combined.get("batch_id") or merged_state.get("batch_id"), len(raw_companies))

    progress_config = merged_state.get("config") or {}
    target_total = int(
        progress_config.get("maxCompanies")
        or progress_config.get("max_companies")
        or progress_config.get("limit")
        or 0
    )

    await publish_progress_event(
        merged_state.get("campaign_id"),
        "campaign:progress",
        {
            "currentStage": combined.get("current_stage", agent.stage.value),
            "stage": combined.get("current_stage", agent.stage.value),
            "status": combined.get("status", JobStatus.RUNNING.value),
            "targetTotal": target_total,
            "discovered": len(combined.get("raw_companies") or merged_state.get("raw_companies") or []),
            "researched": len(combined.get("enriched_companies") or merged_state.get("enriched_companies") or []),
            "qualified": len(combined.get("scored_leads") or merged_state.get("scored_leads") or []),
            "failed": len(combined.get("errors") or merged_state.get("errors") or []),
        },
        org_id=merged_state.get("org_id"),
    )
    return combined


async def discovery_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(DiscoveryAgent(), state)


async def identity_resolve_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(IdentityResolutionAgent(), state)


async def research_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(CompanyResearchAgent(), state)


async def opportunity_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(ServiceOpportunityAgent(), state)


async def dm_finder_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(DecisionMakerFinderAgent(), state)


async def enrichment_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(ContactEnrichmentAgent(), state)


async def verification_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(VerificationAgent(), state)


async def scoring_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(LeadScoringAgent(), state)


async def sales_intel_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(SalesIntelligenceAgent(), state)


async def save_result_node(state: AgentState) -> dict[str, Any]:
    db = DatabaseClient()
    org_id = state.get("org_id") or ""
    campaign_id = state.get("campaign_id")
    batch_id = state.get("batch_id")
    enriched_companies = list(state.get("enriched_companies") or [])
    scored_leads = list(state.get("scored_leads") or [])
    intel_by_comp = dict(state.get("sales_intel_by_company") or {})
    dm_by_comp = dict(state.get("decision_makers_by_company") or {})
    evs_by_comp = dict(state.get("evidences_by_company") or {})
    stage_results = dict(state.get("stage_results") or {})
    errors = list(state.get("errors") or [])

    persisted_company_ids: dict[str, str] = {}
    persisted_lead_ids: list[str] = []

    if org_id and not (state.get("config") or {}).get("skip_db_persist"):
        comp_by_key = {
            (c.get("_company_key") or (c.get("domain") or c.get("name", "")).lower()): c
            for c in enriched_companies
        }
        for key, comp in comp_by_key.items():
            cid = db.upsert_company(org_id, comp)
            if cid:
                persisted_company_ids[key] = cid

        for lead in scored_leads:
            key = (lead.get("metadata") or {}).get("_company_key") or lead.get("company_id", "")
            cid = persisted_company_ids.get(key)
            if not cid:
                continue
            lead_id = db.persist_lead_bundle(
                org_id=org_id,
                campaign_id=campaign_id,
                company_id=cid,
                lead=lead,
                sales_intel=intel_by_comp.get(key, {}),
                decision_makers=dm_by_comp.get(key, []),
                evidences=evs_by_comp.get(key, []),
            )
            if lead_id:
                persisted_lead_ids.append(lead_id)

        if batch_id:
            db.upsert_agent_job(
                org_id=org_id,
                batch_id=batch_id,
                company_id=next(iter(persisted_company_ids.values()), None),
                current_stage=AgentStage.COMPLETED,
                status=JobStatus.COMPLETED,
                retry_count=0,
                stage_results=stage_results,
                error_log=errors,
                job_id=state.get("job_id"),
            )

        qualified_count = sum(
            1
            for l in scored_leads
            if l.get("lead_category") in (LeadCategory.HOT.value, LeadCategory.STRONG.value)
        )
        if campaign_id:
            db.update_campaign_counts(
                campaign_id=campaign_id,
                discovered=len(state.get("raw_companies") or []),
                researched=len(enriched_companies),
                qualified=qualified_count,
                failed=len(errors),
                status="COMPLETED",
                batch_id=batch_id,
            )

    stage_results["save_result"] = {
        "stage": AgentStage.COMPLETED.value,
        "status": JobStatus.COMPLETED.value,
        "persisted_companies": len(persisted_company_ids),
        "persisted_leads": len(persisted_lead_ids),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    await publish_progress_event(
        campaign_id,
        "campaign:completed",
        {
            "status": "COMPLETED",
            "totalDiscovered": len(state.get("raw_companies") or []),
            "totalResearched": len(enriched_companies),
            "totalQualified": len(scored_leads),
            "totalFailed": len(errors),
        },
        org_id=org_id,
    )

    return {
        "current_stage": AgentStage.COMPLETED.value,
        "status": JobStatus.COMPLETED.value,
        "persisted_company_ids": persisted_company_ids,
        "persisted_lead_ids": persisted_lead_ids,
        "stage_results": stage_results,
        "errors": errors,
        "should_fail": False,
    }


async def handle_failure_node(state: AgentState) -> dict[str, Any]:
    if state.get("campaign_halted"):
        return {
            "current_stage": state.get("current_stage") or AgentStage.DISCOVERY.value,
            "status": state.get("status") or "PAUSED",
            "stage_results": dict(state.get("stage_results") or {}),
            "errors": list(state.get("errors") or []),
            "should_fail": False,
        }
    db = DatabaseClient()
    org_id = state.get("org_id") or ""
    campaign_id = state.get("campaign_id")
    batch_id = state.get("batch_id")
    stage_results = dict(state.get("stage_results") or {})
    errors = list(state.get("errors") or [])

    if not errors:
        errors.append(
            {
                "stage": state.get("current_stage", AgentStage.DISCOVERY.value),
                "node": "handle_failure",
                "error": "Pipeline routed to failure handler",
                "status": JobStatus.FAILED_REVIEW_REQUIRED.value,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )

    final_status = (
        JobStatus.FAILED_REVIEW_REQUIRED.value
        if state.get("failed_review_required", True)
        else JobStatus.FAILED.value
    )
    current_stage = state.get("current_stage") or AgentStage.DISCOVERY.value

    if org_id and batch_id and not (state.get("config") or {}).get("skip_db_persist"):
        try:
            stage_enum = AgentStage(current_stage)
        except ValueError:
            stage_enum = AgentStage.DISCOVERY
        db.upsert_agent_job(
            org_id=org_id,
            batch_id=batch_id,
            company_id=None,
            current_stage=stage_enum,
            status=JobStatus.FAILED_REVIEW_REQUIRED,
            retry_count=3,
            stage_results=stage_results,
            error_log=errors,
            job_id=state.get("job_id"),
        )
        if campaign_id:
            db.update_campaign_counts(
                campaign_id=campaign_id,
                discovered=len(state.get("raw_companies") or []),
                researched=len(state.get("enriched_companies") or []),
                qualified=len(state.get("scored_leads") or []),
                failed=max(1, len(errors)),
                status="FAILED",
                batch_id=batch_id,
            )

    stage_results["handle_failure"] = {
        "stage": current_stage,
        "status": final_status,
        "preserved_stages": list(stage_results.keys()),
        "error_count": len(errors),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    await publish_progress_event(
        campaign_id,
        "campaign:failed",
        {
            "status": final_status,
            "currentStage": current_stage,
            "errorCount": len(errors),
        },
    )

    logger.error(
        "orchestrator_pipeline_failed",
        campaign_id=campaign_id,
        status=final_status,
        error_count=len(errors),
    )
    return {
        "current_stage": current_stage,
        "status": final_status,
        "stage_results": stage_results,
        "errors": errors,
        "should_fail": True,
        "failed_review_required": True,
    }
