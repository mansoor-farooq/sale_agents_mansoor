from __future__ import annotations

import asyncio
import structlog
from datetime import datetime, timezone
from typing import Any

from agents.base import BaseAgent
from models.company import EnrichedCompany, RawCompany
from models.enums import AgentStage, JobStatus
from models.evidence import EvidenceRecord
from pydantic import ValidationError
from sources.waterfall import SourceWaterfall
from tools.cache_manager import CacheManager

logger = structlog.get_logger(__name__)
from tools.eligibility import IcpPolicy
from tools.lead_quality import job_signals_enabled
from tools.source_guard import build_source_registry


class CompanyResearchAgent(BaseAgent):
    """A3: Runs Waterfall enrichment (Layers B, D, F, G, H, I) and records attributed Evidence (Rule 1)."""

    name = "research"
    stage = AgentStage.RESEARCH

    def __init__(
        self,
        waterfall: SourceWaterfall | None = None,
        cache: CacheManager | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(**kwargs)
        self.cache = cache or CacheManager()
        self.waterfall = waterfall or SourceWaterfall(cache=self.cache)

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        companies = list(
            state.get("deduplicated_companies")
            or state.get("raw_companies")
            or state.get("discovered_companies")
            or []
        )
        config = dict(state.get("config") or {})
        force_refresh = bool(config.get("force_refresh", False))
        source_configs = state.get("source_configs") or []
        active_codes = set(build_source_registry(source_configs)) or None
        include_job_signals = job_signals_enabled(config)
        sales_only = bool(config.get("salesOnly", config.get("sales_only", True)))
        # The job layer also writes company facts (warehouse, field sales), so filtering
        # its evidence is not enough: sales-only research must not run it at all.
        include_job_signals = include_job_signals and not sales_only
        icp_policy = confirmed_icp_policy(state)
        # A confirmed ICP campaign must inspect the already-resolved official
        # domain for first-party company-fit/contact evidence. The API only
        # provisions the two free discovery sources; website crawling is the
        # mandatory post-discovery evidence stage and must not be silently
        # skipped because no separate tenant row exists for LAYER_G_WEBSITE.
        if icp_policy is not None:
            source_configs = [*source_configs]
            if not any(str(row.get("code") or "") == "LAYER_G_WEBSITE" for row in source_configs):
                # In-memory only: the official-domain evidence stage is
                # required by a confirmed policy, but no tenant DB row is
                # created or changed by the campaign.
                source_configs.append({"code": "LAYER_G_WEBSITE", "isActive": True})
            active_codes = set(active_codes or ())
            active_codes.add("LAYER_G_WEBSITE")

        enriched_list: list[dict[str, Any]] = []
        transient_sources_by_company: dict[str, list[Any]] = {}
        evidence_by_company: dict[str, list[dict[str, Any]]] = {}
        flat_evidences: list[dict[str, Any]] = []

        concurrency = max(1, min(4, int(config.get("researchConcurrency", config.get("research_concurrency", 4)))))
        semaphore = asyncio.Semaphore(concurrency)

        async def research_one(comp: dict[str, Any]) -> tuple[dict[str, Any], str, list[dict[str, Any]], list[Any]]:
            async with semaphore:
                raw_obj = RawCompany(**comp) if not isinstance(comp, RawCompany) else comp
                enriched_obj = EnrichedCompany(**raw_obj.model_dump())
                enriched_obj.raw_data["org_id"] = state.get("org_id")

                key = (enriched_obj.domain or enriched_obj.normalized_name or enriched_obj.name).lower()
                should_refresh = bool(icp_policy) or force_refresh or self.cache.should_refresh_company(comp)

                if should_refresh:
                    enriched_obj, signals = await self.waterfall.enrich_company(
                        enriched_obj,
                        active_source_codes=active_codes,
                        source_configs=source_configs,
                        include_job_signals=include_job_signals,
                        icp_policy=icp_policy,
                        company_fit_only=bool(icp_policy),
                        **({"allow_llm": True} if config.get("allow_llm") is True and icp_policy else {}),
                    )
                    enriched_obj.last_researched_at = datetime.now(timezone.utc)
                else:
                    signals = []

                transient_sources = list(enriched_obj._transient_source_documents)
                enriched_obj._transient_source_documents = []

                comp_evidences: list[dict[str, Any]] = []
                for sig in signals:
                    if not (sig.source_url or "").strip():
                        continue
                    if sales_only and (
                        sig.signal_type == "JOB_POSTING_SPECIFIC"
                        or sig.source_type == "LAYER_H_JOBS"
                    ):
                        continue
                    ev = EvidenceRecord(
                        company_id=enriched_obj.id,
                        service=sig.service,
                        signal=sig.signal,
                        signal_type=sig.signal_type,
                        source_url=sig.source_url,
                        source_type=sig.source_type,
                        source_layer=sig.source_layer,
                        source_reliability=sig.source_reliability,
                        raw_text=sig.raw_text,
                        is_verified=sig.source_reliability >= 0.85,
                    ).model_dump(mode="json")
                    comp_evidences.append(ev)

                # Seed baseline discovery evidence when company has a primary source URL
                if not comp_evidences and enriched_obj.source_url:
                    comp_evidences.append(
                        EvidenceRecord(
                            company_id=enriched_obj.id,
                            signal=f"Company profile observed via {enriched_obj.primary_source}",
                            signal_type="DIRECTORY_LISTING",
                            source_url=enriched_obj.source_url,
                            source_type=enriched_obj.primary_source,
                            source_reliability=enriched_obj.source_reliability,
                        ).model_dump(mode="json")
                    )

                enriched_dict = enriched_obj.model_dump(mode="json")
                enriched_dict["_company_key"] = key
                # Only a full refresh may replace stored facts or move the research date.
                enriched_dict["_research_complete"] = should_refresh and not enriched_obj.raw_data.get(
                    "failed_layers"
                )
                return enriched_dict, key, comp_evidences, transient_sources

        results = await asyncio.gather(*(research_one(comp) for comp in companies))
        for enriched_dict, key, comp_evidences, transient_sources in results:
            enriched_list.append(enriched_dict)
            evidence_by_company[key] = comp_evidences
            flat_evidences.extend(comp_evidences)
            if transient_sources:
                transient_sources_by_company[key] = transient_sources

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "researched_count": len(enriched_list),
            "evidence_count": len(flat_evidences),
            "job_signals_enabled": include_job_signals,
            "sales_only": sales_only,
            "company_fit_only": bool(icp_policy),
            "research_concurrency": concurrency,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "enriched_companies": enriched_list,
            "transient_source_documents_by_company": transient_sources_by_company,
            "research_results": enriched_list,
            "evidences_by_company": evidence_by_company,
            "evidences": flat_evidences,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }


def confirmed_icp_policy(state: dict[str, Any]) -> IcpPolicy | None:
    raw_policy = state.get("icp_policy")
    if not raw_policy:
        return None
    try:
        policy = IcpPolicy.model_validate(raw_policy)
    except (ValidationError, TypeError, ValueError):
        return None
    if not policy.confirmed:
        logger.warning(
            "icp_policy_unconfirmed_legacy_ungated",
            icp_id=policy.id,
            icp_version=policy.version,
            campaign_id=state.get("campaign_id"),
        )
        return None
    return policy


class CompanyContactResearchAgent(BaseAgent):
    """A3 contact pass: fetch public website contact/team data only after the fit gate."""

    name = "contact_research"
    stage = AgentStage.RESEARCH

    def __init__(
        self,
        waterfall: SourceWaterfall | None = None,
        cache: CacheManager | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(**kwargs)
        self.cache = cache or CacheManager()
        self.waterfall = waterfall or SourceWaterfall(cache=self.cache)

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        policy = confirmed_icp_policy(state)
        stage_results = dict(state.get("stage_results") or {})
        permitted = set(state.get("contact_eligible_company_keys") or [])
        companies = list(state.get("enriched_companies") or [])
        source_configs = state.get("source_configs") or []
        active_codes = set(build_source_registry(source_configs)) or None
        active_codes = set(active_codes or ())
        active_codes.add("LAYER_G_WEBSITE")
        source_configs = [*source_configs]
        if not any(str(row.get("code") or "") == "LAYER_G_WEBSITE" for row in source_configs):
            source_configs.append({"code": "LAYER_G_WEBSITE", "isActive": True})
        org_id = str(state.get("org_id") or "")
        updated_by_key: dict[str, dict[str, Any]] = {}
        contact_results_by_company: dict[str, dict[str, Any]] = {}
        transient_sources_by_company = {
            key: list(value)
            for key, value in (state.get("transient_source_documents_by_company") or {}).items()
        }
        new_evidence_by_company: dict[str, list[dict[str, Any]]] = {}
        extracted = 0
        failed = 0

        for comp in companies:
            key = comp.get("_company_key") or (comp.get("domain") or comp.get("name", "")).lower()
            if key not in permitted:
                contact_results_by_company[key] = {"status": "NOT_ELIGIBLE", "reason": "not_eligible"}
                continue
            if not (comp.get("website") or comp.get("domain")):
                contact_results_by_company[key] = {"status": "NO_WEBSITE", "reason": "website_missing"}
                enriched_dict = dict(comp)
                enriched_dict["raw_data"] = {**(comp.get("raw_data") or {}), "contact_research": contact_results_by_company[key]}
                enriched_dict["_company_key"] = key
                updated_by_key[key] = enriched_dict
                continue
            enriched_obj = EnrichedCompany(**{field: value for field, value in comp.items() if not field.startswith("_")})
            enriched_obj.raw_data["org_id"] = org_id
            enriched_obj, signals = await self.waterfall.enrich_company(
                enriched_obj,
                active_source_codes=active_codes,
                source_configs=source_configs,
                include_job_signals=False,
                icp_policy=policy,
                contact_only=True,
            )
            transient_sources = list(enriched_obj._transient_source_documents)
            enriched_obj._transient_source_documents = []
            if transient_sources:
                existing_sources = transient_sources_by_company.setdefault(key, [])
                seen_source_ids = {getattr(source, "id", None) for source in existing_sources}
                for source in transient_sources:
                    source_id = getattr(source, "id", None)
                    if source_id not in seen_source_ids:
                        existing_sources.append(source)
                        seen_source_ids.add(source_id)
            enriched_obj.last_researched_at = datetime.now(timezone.utc)
            enriched_dict = enriched_obj.model_dump(mode="json")
            enriched_dict["_company_key"] = key
            enriched_dict["_research_complete"] = not enriched_obj.raw_data.get("failed_layers")
            crawl_failed = "LAYER_G_WEBSITE" in (enriched_obj.raw_data.get("failed_layers") or [])
            has_public_contact = bool(
                enriched_obj.raw_data.get("website_contacts")
                or enriched_obj.raw_data.get("website_emails")
                or enriched_obj.raw_data.get("website_team_snippets")
            )
            contact_results_by_company[key] = {
                "status": "CRAWL_BLOCKED" if crawl_failed else ("PUBLIC_CONTACTS_FOUND" if has_public_contact else "NO_PUBLIC_CONTACT"),
                "reason": "crawl_blocked" if crawl_failed else ("public_contact_found" if has_public_contact else "nothing_public_found"),
            }
            enriched_dict.setdefault("raw_data", {})["contact_research"] = contact_results_by_company[key]
            updated_by_key[key] = enriched_dict
            extracted += int(has_public_contact)
            failed += int("LAYER_G_WEBSITE" in (enriched_obj.raw_data.get("failed_layers") or []))
            records: list[dict[str, Any]] = []
            for signal in signals:
                if not signal.source_url:
                    continue
                records.append(EvidenceRecord(
                    company_id=enriched_obj.id,
                    signal=signal.signal,
                    signal_type=signal.signal_type,
                    source_url=signal.source_url,
                    source_type=signal.source_type,
                    source_layer=signal.source_layer,
                    source_reliability=signal.source_reliability,
                    raw_text=signal.raw_text,
                    is_verified=signal.source_reliability >= 0.85,
                ).model_dump(mode="json"))
            new_evidence_by_company[key] = records

        result_companies = [updated_by_key.get(
            comp.get("_company_key") or (comp.get("domain") or comp.get("name", "")).lower(), comp
        ) for comp in companies]
        evidence_by_company = dict(state.get("evidences_by_company") or {})
        for key, records in new_evidence_by_company.items():
            existing = list(evidence_by_company.get(key) or [])
            seen = {(row.get("source_url"), row.get("signal")) for row in existing}
            existing.extend(row for row in records if (row.get("source_url"), row.get("signal")) not in seen)
            evidence_by_company[key] = existing
        flat_evidence = [record for records in evidence_by_company.values() for record in records]
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": "PARTIAL" if failed else "COMPLETED",
            "contacts_researched": len(updated_by_key),
            "companies_with_contacts": extracted,
            "failed_website_crawls": failed,
            "paid_contact_providers": 0,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "enriched_companies": result_companies,
            "transient_source_documents_by_company": transient_sources_by_company,
            "evidences_by_company": evidence_by_company,
            "evidences": flat_evidence,
            "contact_research_results_by_company": contact_results_by_company,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
