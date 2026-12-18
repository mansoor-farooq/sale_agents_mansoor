from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import datetime, timezone
import json
from typing import Any
from urllib.parse import urlparse

# Per-(org_id, company_key) locks prevent duplicate upserts when parallel
# campaigns research the same company concurrently (COD-2).
_company_upsert_locks: dict[tuple[str, str], asyncio.Lock] = defaultdict(asyncio.Lock)

import httpx
import redis
import structlog

from agents.a1_discovery import DiscoveryAgent
from agents.a2_identity import IdentityResolutionAgent
from agents.a3_research import CompanyContactResearchAgent, CompanyResearchAgent, confirmed_icp_policy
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
from tools.db import DatabaseClient, DatabaseError
from bench.campaign_output_audit import audit_campaign_result
from tools.eligibility import EligibilityDecision, evaluate_company_fit
from tools.evidence_shadow import build_shadow_decision
from tools.offer_sync import sync_offers_from_website
from tools.run_context import merge_ledgers, run_scope
from tools.run_outcome import RunOutcome, decide_run_outcome, provider_problems
from tools.source_guard import unavailable_source_registry
from tools.crawl_policy import CrawlPolicy, check_url
from tools import metrics
from tools.scraper import scrape_url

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

    metrics.PROGRESS_EVENTS_TOTAL.labels(event).inc()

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
        except Exception as exc:
            metrics.PROGRESS_PUBLISH_FAILURES_TOTAL.labels("redis").inc()
            logger.debug("redis_progress_publish_failed", campaign_id=campaign_id, error=str(exc))

    callback_url = (settings.API_CALLBACK_URL or "").strip()
    if callback_url:
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if settings.INTERNAL_AGENT_SECRET.strip():
            headers["x-internal-secret"] = settings.INTERNAL_AGENT_SECRET.strip()
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                response = await client.post(
                    callback_url,
                    headers=headers,
                    json={"event": event, "campaignId": campaign_id, "orgId": org_id, "data": data},
                )
            if response.status_code >= 400:
                # httpx does not raise on 4xx/5xx: a wrong secret would otherwise fail silently.
                metrics.PROGRESS_PUBLISH_FAILURES_TOTAL.labels("api_callback").inc()
                logger.debug("api_callback_rejected", campaign_id=campaign_id, status=response.status_code)
        except Exception as exc:
            metrics.PROGRESS_PUBLISH_FAILURES_TOTAL.labels("api_callback").inc()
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
        srcs = db.get_source_configs(org_id)
        if srcs is None:
            updates["source_configs"] = unavailable_source_registry()
        elif srcs:
            updates["source_configs"] = srcs
    if org_id and not state.get("scoring_config"):
        updates["scoring_config"] = db.get_scoring_config(org_id)
    return updates


def _database_failure(agent: BaseAgent, state: AgentState, exc: DatabaseError) -> dict[str, Any]:
    errors = list(state.get("errors") or [])
    errors.append(
        {
            "agent": agent.name,
            "stage": agent.stage.value,
            "error": str(exc),
            "status": JobStatus.FAILED_REVIEW_REQUIRED.value,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )
    return {
        "current_stage": agent.stage.value,
        "status": JobStatus.FAILED_REVIEW_REQUIRED.value,
        "errors": errors,
        "should_fail": True,
        "failed_review_required": True,
    }


def _halt_status(db: DatabaseClient, campaign_id: str | None) -> str | None:
    """PAUSED or CANCELLED when a person asked the run to stop."""
    if not campaign_id:
        return None
    try:
        live = db.get_campaign_status(campaign_id)
    except DatabaseError:
        return None
    return live if live in ("PAUSED", "CANCELLED") else None


def _target_total(config: dict[str, Any]) -> int:
    return int(config.get("maxCompanies") or config.get("max_companies") or config.get("limit") or 0)


async def _run_agent_node(agent: BaseAgent, state: AgentState) -> dict[str, Any]:
    db = DatabaseClient()
    if state.get("campaign_halted"):
        return {"should_fail": True, "campaign_halted": True}

    campaign_id = state.get("campaign_id")
    if campaign_id and not (state.get("config") or {}).get("skip_db_persist"):
        live_status = _halt_status(db, campaign_id)
        if live_status:
            logger.info("campaign_halted_cooperatively", campaign_id=campaign_id, status=live_status)
            return {
                "current_stage": agent.stage.value,
                "status": live_status,
                "should_fail": True,
                "campaign_halted": True,
            }

    try:
        context_updates = _ensure_org_context(state, db)
    except DatabaseError as exc:
        return _database_failure(agent, state, exc)
    merged_state: dict[str, Any] = {**state, **context_updates}

    config = merged_state.get("config") or {}
    if config.get("retry_delay_seconds") is not None:
        agent.retry_delay_seconds = float(config["retry_delay_seconds"])

    with run_scope(merged_state.get("org_id")) as calls:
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
    combined["provider_calls"] = merge_ledgers(merged_state.get("provider_calls") or {}, calls)
    if result.get("should_fail"):
        combined["current_stage"] = agent.stage.value
        # COD-12: if the campaign was halted while the node was executing, the
        # agent's exception is halt-induced — reclassify to avoid a spurious
        # FAILED_REVIEW_REQUIRED status that would mask the actual pause.
        if campaign_id and not combined.get("campaign_halted"):
            live_status = _halt_status(db, campaign_id)
            if live_status:
                logger.info("campaign_halted_detected_post_execution", campaign_id=campaign_id, status=live_status)
                combined["campaign_halted"] = True
                combined["status"] = live_status
                combined["failed_review_required"] = False

    if campaign_id and not config.get("skip_db_persist"):
        raw_companies = list(combined.get("raw_companies") or merged_state.get("raw_companies") or [])
        enriched_companies = list(combined.get("enriched_companies") or merged_state.get("enriched_companies") or [])
        scored_leads = list(combined.get("scored_leads") or merged_state.get("scored_leads") or [])
        errors = list(combined.get("errors") or merged_state.get("errors") or [])
        try:
            db.update_campaign_counts(
                campaign_id=campaign_id,
                discovered=len(raw_companies),
                researched=len(enriched_companies),
                qualified=qualified_lead_count(scored_leads),
                failed=len(errors),
            )
            pass
        except DatabaseError as exc:
            # Live counters only; the final save reports what was really stored.
            logger.warning("progress_counts_not_saved", campaign_id=campaign_id, error=str(exc))

    target_total = _target_total(merged_state.get("config") or {})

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
            "qualified": qualified_lead_count(combined.get("scored_leads") or merged_state.get("scored_leads") or []),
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
    own_url = str((state.get("config") or {}).get("own_website_url") or "").strip()
    if own_url and not state.get("service_configs"):
        synced = await sync_offers_from_website(own_url)
        if synced:
            state = {**state, "service_configs": synced}
    return await _run_agent_node(ServiceOpportunityAgent(), state)


class CompanyFitGateAgent(BaseAgent):
    """Gate confirmed campaign contact work on company-only observed eligibility facts."""

    name = "company_fit_gate"
    stage = AgentStage.RESEARCH

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        companies = list(state.get("enriched_companies") or [])
        stage_results = dict(state.get("stage_results") or {})
        policy = confirmed_icp_policy(state)
        fit_by_company: dict[str, dict[str, Any]] = {}
        eligible_keys: list[str] = []
        updated_companies: list[dict[str, Any]] = []

        for company in companies:
            key = company.get("_company_key") or (company.get("domain") or company.get("name", "")).lower()
            if policy is None:
                result = {
                    "status": "LEGACY_UNGATED",
                    "contact_extraction_allowed": True,
                    "suppressed": False,
                    "rules": [],
                }
                eligible_keys.append(key)
            else:
                shadow = build_shadow_decision(
                    company,
                    org_id=str(state.get("org_id") or ""),
                    policy=policy,
                    exclusion_entries=state.get("exclusion_entries") or [],
                )
                decision = EligibilityDecision.model_validate(shadow["decision"])
                result = evaluate_company_fit(decision)
                result["icp_id"] = policy.id
                result["icp_version"] = policy.version
                if result["contact_extraction_allowed"]:
                    eligible_keys.append(key)
            fit_by_company[key] = result
            enriched_company = dict(company)
            if policy is not None:
                raw_data = dict(enriched_company.get("raw_data") or {})
                raw_data["company_fit_gate"] = result
                enriched_company["raw_data"] = raw_data
            updated_companies.append(enriched_company)

        passed = sum(item["status"] == "PASS" for item in fit_by_company.values())
        needs_evidence = sum(item["status"] == "NEEDS_EVIDENCE" for item in fit_by_company.values())
        rejected = sum(item["status"] == "REJECTED" for item in fit_by_company.values())
        legacy = policy is None
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": "SKIPPED_UNCONFIRMED_POLICY" if legacy else "COMPLETED",
            "policy_confirmed": not legacy,
            "companies_checked": 0 if legacy else len(companies),
            "company_fit_pass": passed,
            "needs_evidence": needs_evidence,
            "rejected": rejected,
            "contact_eligible": len(eligible_keys),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "enriched_companies": updated_companies,
            "company_fit_by_company": fit_by_company,
            "contact_eligible_company_keys": eligible_keys,
            "company_fit_enforced": not legacy,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }


async def dm_finder_node(state: AgentState) -> dict[str, Any]:
    if not state.get("company_fit_enforced"):
        return await _run_agent_node(DecisionMakerFinderAgent(), state)
    eligible = set(state.get("contact_eligible_company_keys") or [])
    filtered = [
        company for company in (state.get("enriched_companies") or [])
        if (company.get("_company_key") or (company.get("domain") or company.get("name", "")).lower()) in eligible
    ]
    config = dict(state.get("config") or {})
    config.update({"free_only": True, "enable_active_dm_search": False})
    scoped_state = {**state, "enriched_companies": filtered, "config": config}
    return await _run_agent_node(DecisionMakerFinderAgent(), scoped_state)


async def enrichment_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(ContactEnrichmentAgent(), state)


async def verification_node(state: AgentState) -> dict[str, Any]:
    if not state.get("company_fit_enforced"):
        return await _run_agent_node(VerificationAgent(), state)
    config = {**(state.get("config") or {}), "free_only": True}
    return await _run_agent_node(VerificationAgent(), {**state, "config": config})


async def contact_fit_gate_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(CompanyFitGateAgent(), state)


async def contact_research_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(CompanyContactResearchAgent(), state)


async def scoring_node(state: AgentState) -> dict[str, Any]:
    result = await _run_agent_node(LeadScoringAgent(), state)
    result["transient_source_documents_by_company"] = {}
    return result


async def sales_intel_node(state: AgentState) -> dict[str, Any]:
    return await _run_agent_node(SalesIntelligenceAgent(), state)


def _campaign_audit_rows(state: AgentState) -> tuple[list[dict[str, Any]], list[str]]:
    """Build audit inputs from already-observed campaign artifacts only."""
    rows: list[dict[str, Any]] = []
    urls: list[str] = []
    for company in state.get("enriched_companies") or []:
        raw_data = dict(company.get("raw_data") or {})
        claims = [item for item in raw_data.get("website_claims") or [] if isinstance(item, dict)]
        contacts = [item for item in raw_data.get("website_contacts") or [] if isinstance(item, dict)]
        website = str(company.get("website") or "").strip()
        expected_host = (urlparse(
            str(company.get("domain") or website)
            if "://" in str(company.get("domain") or website)
            else "https://" + str(company.get("domain") or website)
        ).hostname or "").casefold().removeprefix("www.").rstrip(".")
        company_urls: list[str] = []
        if website.startswith(("https://", "http://")) and expected_host:
            company_urls.append(website)
        for claim in claims:
            source_url = str(claim.get("source_url") or "").strip()
            source_host = (urlparse(source_url).hostname or "").casefold().removeprefix("www.").rstrip(".")
            if source_url and source_host == expected_host:
                company_urls.append(source_url)
        for contact in contacts:
            source_values = contact.get("source_urls") or [contact.get("source_url")]
            source_values = source_values if isinstance(source_values, list) else [source_values]
            for source_url in source_values:
                source_host = (urlparse(str(source_url)).hostname or "").casefold().removeprefix("www.").rstrip(".")
                if isinstance(source_url, str) and source_url.strip() and source_host == expected_host:
                    company_urls.append(source_url.strip())
        for source_url in company_urls:
            if source_url not in urls:
                urls.append(source_url)
        key = company.get("_company_key") or company.get("domain") or company.get("name", "")
        rows.append({
            "company_name": company.get("name"),
            "resolved_domain": company.get("domain") or website,
            "domain_status": (raw_data.get("domain_resolution") or {}).get("status")
            if isinstance(raw_data.get("domain_resolution"), dict) else company.get("domain_status"),
            "claims": claims,
            "contacts": contacts,
            "_company_key": key,
        })
    return rows, urls


def _campaign_audit_digest(audited: dict[str, Any]) -> dict[str, Any]:
    """Strip fetched page text and retain only bounded audit metadata."""
    companies: list[dict[str, Any]] = []
    for company in audited.get("companies") or []:
        claim_counts: dict[str, int] = {}
        for claim in company.get("claim_results") or []:
            status = str(claim.get("status") or "UNVERIFIED")
            claim_counts[status] = claim_counts.get(status, 0) + 1
        contacts = company.get("contacts") or []
        companies.append({
            "company_name": company.get("company_name"),
            "resolved_domain": company.get("resolved_domain"),
            "domain_status": company.get("domain_status"),
            "claim_counts": claim_counts,
            "contact_count": len(contacts),
            "source_backed_contact_count": sum(item.get("status") == "SUPPORTED" for item in contacts),
            "unsourced_contact_count": int(company.get("unsourced_contact_count") or 0),
        })
    return {"summary": dict(audited.get("summary") or {}), "companies": companies}


async def campaign_output_audit_node(state: AgentState) -> dict[str, Any]:
    """Re-fetch existing campaign sources and record a read-only evidence digest."""
    stage_results = dict(state.get("stage_results") or {})
    config = state.get("config") or {}
    if config.get("skip_db_persist"):
        stage_results["campaign_output_audit"] = {
            "status": "SKIPPED", "reason": "skip_db_persist test/smoke run", "pages_fetched": 0,
        }
        return {"stage_results": stage_results, "campaign_output_audit": stage_results["campaign_output_audit"]}

    rows, urls = _campaign_audit_rows(state)
    max_urls = max(1, min(int(config.get("audit_max_pages") or 12), 50))
    selected_urls = urls[:max_urls]
    pages: dict[str, dict[str, Any]] = {}
    fetch_results: list[dict[str, Any]] = []
    for url in selected_urls:
        policy, reason = check_url(url)
        if policy is not CrawlPolicy.ALLOWED_AUTOMATED:
            fetch_results.append({"url": url, "status": "BLOCKED", "reason": str(reason)})
            continue
        try:
            page = await scrape_url(url, use_playwright=False, respect_robots=True)
        except Exception as exc:
            fetch_results.append({"url": url, "status": "ERROR", "reason": type(exc).__name__})
            continue
        outcome = str(getattr(page, "outcome", "OK") or "OK")
        final_url = str(getattr(page, "final_url", "") or url)
        fetch_results.append({"url": url, "status": outcome})
        if outcome == "OK" and (getattr(page, "text", "") or getattr(page, "raw_html", "")):
            page_payload = {
                "text": getattr(page, "text", ""),
                "raw_html": getattr(page, "raw_html", ""),
                "retrieved_at": getattr(page, "retrieved_at", None),
            }
            pages[final_url] = page_payload
            if final_url != url:
                pages[url] = page_payload

    audited = audit_campaign_result(
        {"companies": rows, "run_metrics": {"paid_provider_calls": 0, "gemini_calls": 0}},
        pages,
        now=datetime.now(timezone.utc),
    )
    digest = _campaign_audit_digest(audited)
    blocked = sum(item["status"] == "BLOCKED" for item in fetch_results)
    failed = sum(item["status"] not in {"OK", "BLOCKED"} for item in fetch_results)
    if not selected_urls:
        status = "SKIPPED"
    elif not pages and (blocked or failed):
        status = "BLOCKED"
    elif blocked or failed:
        status = "PARTIAL"
    else:
        status = "COMPLETED"
    fetch_failures = [
        item for item in fetch_results if item.get("status") not in {"OK"}
    ]
    stage_results["campaign_output_audit"] = {
        "status": status,
        "urls_requested": len(selected_urls),
        "urls_checked": list(selected_urls),
        "pages_fetched": len(pages),
        "fetch_results": fetch_results,
        "fetch_failures": fetch_failures,
        "digest": digest,
        "paid_provider_calls": 0,
        "gemini_calls": 0,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    return {
        "stage_results": stage_results,
        "campaign_output_audit": stage_results["campaign_output_audit"],
    }


def qualified_lead_count(leads: list[dict[str, Any]]) -> int:
    return sum(lead.get("lead_category") in (LeadCategory.HOT.value, LeadCategory.STRONG.value) for lead in leads)


async def save_result_node(state: AgentState) -> dict[str, Any]:
    db = DatabaseClient()
    org_id = state.get("org_id") or ""
    campaign_id = state.get("campaign_id")
    enriched_companies = list(state.get("enriched_companies") or [])
    scored_leads = list(state.get("scored_leads") or [])
    intel_by_comp = dict(state.get("sales_intel_by_company") or {})
    dm_by_comp = dict(state.get("decision_makers_by_company") or {})
    contact_results_by_comp = dict(state.get("contact_research_results_by_company") or {})
    evs_by_comp = dict(state.get("evidences_by_company") or {})
    stage_results = dict(state.get("stage_results") or {})
    errors = list(state.get("errors") or [])

    persisted_company_ids: dict[str, str] = {}
    persisted_lead_ids: list[str] = []
    save_failures = 0
    evidence_persistence_warnings: list[str] = []

    def note_save_failure(what: str, exc: DatabaseError) -> None:
        nonlocal save_failures
        save_failures += 1
        errors.append(
            {
                "stage": "PERSISTENCE",
                "error": f"Could not save {what}: {exc}",
                "status": JobStatus.FAILED_REVIEW_REQUIRED.value,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )

    if org_id and not (state.get("config") or {}).get("skip_db_persist"):
        comp_by_key = {
            (c.get("_company_key") or (c.get("domain") or c.get("name", "")).lower()): c
            for c in enriched_companies
        }
        for key, comp in comp_by_key.items():
            async with _company_upsert_locks[(org_id, key)]:
                try:
                    cid = db.upsert_company(org_id, comp)
                except DatabaseError as exc:
                    note_save_failure(f"company {comp.get('name')}", exc)
                    continue
            if cid:
                persisted_company_ids[key] = cid
                for warning in comp.get("_persistence_warnings") or []:
                    if warning not in evidence_persistence_warnings:
                        evidence_persistence_warnings.append(str(warning))
            # Release the per-company lock slot once upsert is done.
            _company_upsert_locks.pop((org_id, key), None)

        for lead in scored_leads:
            key = (lead.get("metadata") or {}).get("_company_key") or lead.get("company_id", "")
            cid = persisted_company_ids.get(key)
            if not cid:
                continue
            company_raw_data = (comp_by_key.get(key) or {}).get("raw_data") or {}
            lead["contact_research"] = contact_results_by_comp.get(key) or company_raw_data.get("contact_research")
            try:
                lead_id = db.persist_lead_bundle(
                    org_id=org_id,
                    campaign_id=campaign_id,
                    company_id=cid,
                    lead=lead,
                    sales_intel=intel_by_comp.get(key, {}),
                    decision_makers=dm_by_comp.get(key, []),
                    evidences=evs_by_comp.get(key, []),
                    company_domain=(comp_by_key.get(key) or {}).get("domain") or (comp_by_key.get(key) or {}).get("website"),
                )
            except DatabaseError as exc:
                note_save_failure(f"lead for {key}", exc)
                continue
            if lead_id and lead_id not in persisted_lead_ids:
                persisted_lead_ids.append(lead_id)

    persisting = bool(org_id) and not (state.get("config") or {}).get("skip_db_persist")
    providers = dict(state.get("provider_calls") or {})
    # Without persistence (tests, smoke runs) the scored leads are the result.
    outcome = decide_run_outcome(
        providers=providers,
        saved_leads=len(persisted_lead_ids) if persisting else len(scored_leads),
        save_failures=save_failures,
    )
    run_summary = {
        "outcome": outcome.value,
        "requested": _target_total(state.get("config") or {}),
        "discovered": len(state.get("raw_companies") or []),
        "savedLeads": len(persisted_lead_ids),
        "saveFailures": save_failures,
        "evidencePersistenceWarnings": evidence_persistence_warnings,
        "providerProblems": provider_problems(providers),
    }
    stage_results["run_summary"] = run_summary
    final_status = "FAILED" if outcome is RunOutcome.FAILED else "COMPLETED"
    qualified_count = qualified_lead_count(scored_leads)

    if persisting:
        try:
            if campaign_id:
                db.update_campaign_counts(
                    campaign_id=campaign_id,
                    discovered=len(state.get("raw_companies") or []),
                    researched=len(enriched_companies),
                    qualified=qualified_count,
                    failed=len(errors),
                    status=final_status,
                )
                db.update_campaign_run_data(
                    campaign_id=campaign_id,
                    stage_results=stage_results,
                    error_log=errors,
                    run_summary=run_summary,
                )
        except DatabaseError as exc:
            note_save_failure("the run result", exc)
            final_status = "FAILED"
            run_summary["outcome"] = RunOutcome.FAILED.value
        final_status = _halt_status(db, campaign_id) or final_status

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
            "status": final_status,
            "runSummary": run_summary,
            "totalDiscovered": len(state.get("raw_companies") or []),
            "totalResearched": len(enriched_companies),
            "totalQualified": qualified_count,
            "totalFailed": len(errors),
        },
        org_id=org_id,
    )

    return {
        "current_stage": AgentStage.COMPLETED.value,
        "status": JobStatus.FAILED.value if final_status == "FAILED" else JobStatus.COMPLETED.value,
        "run_summary": run_summary,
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
            "transient_source_documents_by_company": {},
            "should_fail": False,
        }
    db = DatabaseClient()
    org_id = state.get("org_id") or ""
    campaign_id = state.get("campaign_id")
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

    if org_id and campaign_id and not (state.get("config") or {}).get("skip_db_persist"):
        try:
            db.update_campaign_counts(
                campaign_id=campaign_id,
                discovered=len(state.get("raw_companies") or []),
                researched=len(state.get("enriched_companies") or []),
                qualified=qualified_lead_count(state.get("scored_leads") or []),
                failed=max(1, len(errors)),
                status="FAILED",
            )
            db.update_campaign_run_data(
                campaign_id=campaign_id,
                stage_results=stage_results,
                error_log=errors,
            )
        except DatabaseError as exc:
            logger.error("failure_state_not_saved", campaign_id=campaign_id, error=str(exc))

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
        "transient_source_documents_by_company": {},
        "should_fail": True,
        "failed_review_required": final_status == JobStatus.FAILED_REVIEW_REQUIRED.value,
    }
