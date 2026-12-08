from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any

from agents.base import BaseAgent
from models.company import EnrichedCompany, RawCompany
from models.enums import AgentStage, JobStatus
from models.evidence import EvidenceRecord
from pydantic import ValidationError
from sources.waterfall import SourceWaterfall
from tools.cache_manager import CacheManager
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
        icp_policy: IcpPolicy | None = None
        raw_icp_policy = state.get("icp_policy")
        if raw_icp_policy:
            try:
                icp_policy = IcpPolicy.model_validate(raw_icp_policy)
            except (ValidationError, TypeError, ValueError):
                icp_policy = None

        enriched_list: list[dict[str, Any]] = []
        evidence_by_company: dict[str, list[dict[str, Any]]] = {}
        flat_evidences: list[dict[str, Any]] = []

        concurrency = max(1, min(4, int(config.get("researchConcurrency", config.get("research_concurrency", 4)))))
        semaphore = asyncio.Semaphore(concurrency)

        async def research_one(comp: dict[str, Any]) -> tuple[dict[str, Any], str, list[dict[str, Any]]]:
            async with semaphore:
                raw_obj = RawCompany(**comp) if not isinstance(comp, RawCompany) else comp
                enriched_obj = EnrichedCompany(**raw_obj.model_dump())
                enriched_obj.raw_data["org_id"] = state.get("org_id")

                key = (enriched_obj.domain or enriched_obj.normalized_name or enriched_obj.name).lower()
                should_refresh = force_refresh or self.cache.should_refresh_company(comp)

                if should_refresh:
                    enriched_obj, signals = await self.waterfall.enrich_company(
                        enriched_obj,
                        active_source_codes=active_codes,
                        source_configs=source_configs,
                        include_job_signals=include_job_signals,
                        icp_policy=icp_policy,
                    )
                    enriched_obj.last_researched_at = datetime.now(timezone.utc)
                else:
                    signals = []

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
                return enriched_dict, key, comp_evidences

        results = await asyncio.gather(*(research_one(comp) for comp in companies))
        for enriched_dict, key, comp_evidences in results:
            enriched_list.append(enriched_dict)
            evidence_by_company[key] = comp_evidences
            flat_evidences.extend(comp_evidences)

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "researched_count": len(enriched_list),
            "evidence_count": len(flat_evidences),
            "job_signals_enabled": include_job_signals,
            "sales_only": sales_only,
            "research_concurrency": concurrency,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "enriched_companies": enriched_list,
            "research_results": enriched_list,
            "evidences_by_company": evidence_by_company,
            "evidences": flat_evidences,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
