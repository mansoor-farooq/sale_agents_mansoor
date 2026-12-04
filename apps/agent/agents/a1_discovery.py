from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from agents.base import BaseAgent
from models.company import RawCompany
from models.enums import AgentStage, DiscoveryMode, JobStatus
from sources.waterfall import SourceWaterfall
from tools.identity_matcher import extract_domain, normalize_name


class DiscoveryAgent(BaseAgent):
    """A1: Discovers candidate companies via SourceWaterfall (Layers A-I) with mandatory source_url (Rule 1)."""

    name = "discovery"
    stage = AgentStage.DISCOVERY

    def __init__(self, waterfall: SourceWaterfall | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.waterfall = waterfall or SourceWaterfall()

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        mode = state.get("mode") or DiscoveryMode.INDUSTRY_DISCOVERY.value
        config = dict(state.get("config") or {})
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
                *as_terms(config.get("serviceKeywords")),
                *as_terms(config.get("buyingSignals")),
            ])),
        }
        if raw_limit:
            query_params["limit"] = int(raw_limit)
        raw_list = await self.waterfall.discover_companies(
            mode=mode,
            query_params=query_params,
            source_configs=state.get("source_configs") or [],
        )
        source_errors = list(query_params.get("_source_errors") or [])

        valid_companies: list[dict[str, Any]] = []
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
            valid_companies.append(rc.model_dump(mode="json"))

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "discovered_count": len(valid_companies),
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
        )
        # A real campaign must not report a successful zero-result run when every
        # discovery source failed. Deterministic tests can still use skip_db_persist.
        source_failure = bool(
            source_errors
            and not valid_companies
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
