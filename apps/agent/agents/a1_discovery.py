from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from agents.base import BaseAgent
from models.company import RawCompany
from models.enums import AgentStage, DiscoveryMode, JobStatus
from sources.waterfall import SourceWaterfall
from tools.geography import MISMATCH, UNKNOWN, evaluate_geography, target_geography
from tools.identity_matcher import extract_domain, normalize_name
from tools.lead_quality import (
    ai_pre_verify_buyer,
    is_sales_company_candidate,
    is_verified_sales_company_candidate,
    job_signals_enabled,
    verified_only_enabled,
)
from tools.llm import LLMClient


class DiscoveryAgent(BaseAgent):
    """A1: Discovers candidate companies via SourceWaterfall (Layers A-I) with mandatory source_url (Rule 1)."""

    name = "discovery"
    stage = AgentStage.DISCOVERY

    def __init__(self, waterfall: SourceWaterfall | None = None, llm: LLMClient | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.waterfall = waterfall or SourceWaterfall()
        self.llm = llm or LLMClient()

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        mode = state.get("mode") or DiscoveryMode.INDUSTRY_DISCOVERY.value
        config = dict(state.get("config") or {})
        sales_only = bool(config.get("salesOnly", config.get("sales_only", True)))
        verified_only = verified_only_enabled(config) if sales_only else False
        include_job_signals = job_signals_enabled(config)
        discovery_modes = config.get("discoveryModes") or config.get("discovery_modes") or []
        if not isinstance(discovery_modes, list):
            discovery_modes = [str(discovery_modes)]
        raw_limit = config.get("limit") or config.get("maxCompanies") or config.get("max_companies")
        def as_terms(value: Any) -> list[str]:
            if isinstance(value, str):
                return [term.strip() for term in value.split(",") if term.strip()]
            if isinstance(value, (list, tuple, set)):
                return [str(term).strip() for term in value if str(term).strip()]
            return []

        query_params = {
            **config,
            "org_id": state.get("org_id"),
            "campaign_id": state.get("campaign_id"),
            "country": config.get("country") or "Pakistan",
            "discovery_modes": discovery_modes,
            "service_focus": config.get("service_focus") or config.get("service") or "",
            "service_focuses": config.get("service_focuses") or [],
            "provinces": config.get("provinces") or [],
            "cities": config.get("cities") or [],
            "areas": config.get("areas") or [],
            "keywords": list(dict.fromkeys([
                *as_terms(config.get("keywords")),
                *([] if not include_job_signals else as_terms(config.get("buyingSignals"))),
            ])),
            "sales_only": sales_only,
            "verified_only": verified_only,
            "include_job_signals": include_job_signals,
        }
        if raw_limit:
            query_params["limit"] = int(raw_limit)
        raw_list = await self.waterfall.discover_companies(
            mode=mode,
            query_params=query_params,
            source_configs=state.get("source_configs") or [],
        )
        source_errors = list(query_params.get("_source_errors") or [])
        source_provenance = list(query_params.get("_source_provenance") or [])
        answered_sources = sorted({
            str(item.get("source"))
            for item in source_provenance
            if isinstance(item, dict)
            and item.get("status") in {"OK", "EMPTY"}
            and item.get("source")
        })
        # A source that handed back candidates clearly answered, even when only
        # its non-first endpoint worked (success is not in run-level provenance).
        answered_sources = sorted({
            *answered_sources,
            *(
                str(item.get("primary_source") if isinstance(item, dict) else item.primary_source)
                for item in raw_list
                if (item.get("primary_source") if isinstance(item, dict) else item.primary_source)
            ),
        })
        rejected_candidates = list(query_params.get("_rejected_candidates") or [])

        target_geo = target_geography(query_params)
        valid_companies: list[dict[str, Any]] = []
        rejected_records: list[dict[str, str]] = []
        for item in raw_list:
            rc = item if isinstance(item, RawCompany) else RawCompany(**item)
            if not (rc.source_url or "").strip():
                continue
            if not rc.normalized_name:
                rc.normalized_name = normalize_name(rc.name)
            if not rc.domain and rc.website:
                rc.domain = extract_domain(rc.website)
            if rc.source_url not in rc.source_urls:
                rc.source_urls.append(rc.source_url)
            wikidata_raw = rc.raw_data.get("wikidata") if isinstance(rc.raw_data.get("wikidata"), dict) else {}
            geo_status, geo_reason = evaluate_geography(
                target_geo,
                city=rc.city,
                area=rc.area,
                province=rc.province,
                address_texts=[rc.full_address, *(wikidata_raw.get("headquarters_labels") or [])],
            )
            if geo_status == MISMATCH:
                rejected_records.append(
                    {"name": rc.name, "source": rc.primary_source, "reason": f"geography_mismatch: {geo_reason}"}
                )
                continue
            rc.raw_data["geography_check"] = {
                "status": geo_status,
                "reason": geo_reason,
                "unconfirmed": geo_status == UNKNOWN,
            }
            accepted, rejection_reason = (
                is_verified_sales_company_candidate(rc.model_dump(mode="json"))
                if verified_only
                else is_sales_company_candidate(rc.model_dump(mode="json"), sales_only=sales_only)
            )
            if accepted and (config.get("ai_pre_verify") or config.get("aiPreVerify")):
                accepted, rejection_reason = await ai_pre_verify_buyer(
                    rc.model_dump(mode="json"),
                    llm=self.llm,
                    sales_only=sales_only,
                )
            if not accepted:
                rejected_records.append(
                    {
                        "name": rc.name,
                        "source": rc.primary_source,
                        "reason": rejection_reason or "sales_quality_filter",
                    }
                )
                continue
            valid_companies.append(rc.model_dump(mode="json"))

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "discovered_count": len(valid_companies),
            "rejected_count": len(rejected_candidates) + len(rejected_records),
            "rejected_candidates": (rejected_candidates + rejected_records)[:25],
            "sales_only": sales_only,
            "verified_only": verified_only,
            "job_signals_enabled": include_job_signals,
            "answered_sources": answered_sources,
            "layer_report": list(query_params.get("_layer_report") or []),
            "duplicates_folded": int(query_params.get("_layer_duplicates_folded") or 0),
            "source_errors": source_errors,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        errors = list(state.get("errors") or [])
        errors.extend(
            {
                "stage": self.stage.value,
                "source": item.get("source"),
                "error": item.get("error") or "Discovery source failed",
                "status": JobStatus.FAILED_REVIEW_REQUIRED.value,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
            for item in source_errors
            # A source that answered through a fallback endpoint is not a failed
            # source; its endpoint errors stay visible in stage_results only.
            if item.get("source") not in answered_sources
        )
        # Fail the discovery stage only when errors left no valid candidates and
        # no source returned a valid response. A provider outage alongside an
        # EMPTY response is a partial/no-result run, not a total source outage.
        source_failure = bool(
            source_errors
            and not valid_companies
            and not answered_sources
            and not config.get("skip_db_persist")
        )
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.FAILED_REVIEW_REQUIRED.value if source_failure else JobStatus.RUNNING.value,
            "raw_companies": valid_companies,
            "discovered_companies": valid_companies,
            "stage_results": stage_results,
            "errors": errors,
            "should_fail": source_failure,
            "failed_review_required": source_failure,
        }
