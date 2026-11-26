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
        query_params = {
            **config,
            "org_id": state.get("org_id"),
            "campaign_id": state.get("campaign_id"),
        }
        raw_list = await self.waterfall.discover_companies(
            mode=mode,
            query_params=query_params,
            source_configs=state.get("source_configs") or [],
        )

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
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "raw_companies": valid_companies,
            "discovered_companies": valid_companies,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
