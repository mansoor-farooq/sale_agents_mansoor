from __future__ import annotations

import time
from typing import Any

import httpx
import structlog

from models.company import EnrichedCompany, RawCompany
from models.enums import DiscoveryMode
from models.evidence import BusinessSignal
from sources.base import BaseSource
from sources.layer_a_internal import InternalDBSource
from sources.layer_b_fbr import FBRRegistrySource
from sources.layer_c_chambers import ChambersDirectorySource
from sources.layer_d_secp import SECPRegistrySource
from sources.layer_e_search import SearchEngineSource
from sources.layer_f_social import SocialBusinessSource
from sources.layer_g_website import WebsiteAnalyzerSource
from sources.layer_h_jobs import JobSignalsSource
from sources.layer_i_b2b import B2BProviderSource
from sources.layer_j_osm import OSMOverpassSource
from tools.cache_manager import CacheManager
from tools.rate_limiter import RateLimiter
from tools.source_guard import (
    ACCESS_PAUSE_STATUSES,
    SourceGuard,
    build_source_registry,
    sanitize_incident_text,
    source_skip_reason,
)
from tools.scraper import parse_retry_after_seconds
from tools.query_builder import country_search_code
from tools.run_context import record_call, status_from_exception

logger = structlog.get_logger()


class SourceWaterfall:
    """Orchestrates Layers A-I discovery by DiscoveryMode and company enrichment."""

    def __init__(
        self,
        cache: CacheManager | None = None,
        rate_limiter: RateLimiter | None = None,
    ) -> None:
        self.cache = cache or CacheManager()
        self.rate_limiter = rate_limiter or RateLimiter()

        self.layer_a = InternalDBSource(cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_b = FBRRegistrySource(cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_c = ChambersDirectorySource(cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_d = SECPRegistrySource(cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_e = SearchEngineSource(cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_f = SocialBusinessSource(search_source=self.layer_e, cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_g = WebsiteAnalyzerSource(cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_h = JobSignalsSource(search_source=self.layer_e, cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_i = B2BProviderSource(cache=self.cache, rate_limiter=self.rate_limiter)
        self.layer_j = OSMOverpassSource(cache=self.cache, rate_limiter=self.rate_limiter)

    def layers_for_discovery_mode(self, mode: DiscoveryMode | str) -> list[BaseSource]:
        mode_val = mode.value if isinstance(mode, DiscoveryMode) else str(mode)
        mapping: dict[str, list[BaseSource]] = {
            DiscoveryMode.INDUSTRY_DISCOVERY.value: [self.layer_c, self.layer_b, self.layer_e, self.layer_a],
            DiscoveryMode.SERVICE_OPPORTUNITY.value: [self.layer_e, self.layer_b, self.layer_c, self.layer_a],
            DiscoveryMode.GEOGRAPHIC.value: [self.layer_e, self.layer_c, self.layer_b, self.layer_a],
            DiscoveryMode.SOURCE_IMPORT.value: [self.layer_c, self.layer_b],
            DiscoveryMode.CROSS_SELL.value: [self.layer_a],
            DiscoveryMode.SIMILAR_COMPANY.value: [self.layer_a, self.layer_e, self.layer_c],
        }
        return mapping.get(mode_val, [self.layer_c, self.layer_e, self.layer_a])

    async def discover_companies(
        self,
        mode: DiscoveryMode | str,
        query_params: dict[str, Any],
        source_configs: list[dict[str, Any]] | None = None,
    ) -> list[RawCompany]:
        limit = int(
            query_params.get("limit")
            or query_params.get("maxCompanies")
            or query_params.get("max_companies")
            or 20
        )
        discovered: list[RawCompany] = []
        source_errors = query_params.setdefault("_source_errors", [])
        guard = SourceGuard(org_id=query_params.get("org_id"))
        registry = build_source_registry(source_configs)
        is_pakistan = country_search_code(query_params.get("country") or "Pakistan") == "pk"
        pakistan_only_discovery = {"LAYER_B_REGISTRIES", "LAYER_C_CHAMBERS"}

        if isinstance(query_params.get("seed_companies"), list):
            for item in query_params["seed_companies"]:
                discovered.append(item if isinstance(item, RawCompany) else RawCompany(**item))

        selected_modes = query_params.get("discovery_modes") or query_params.get("discoveryModes") or [mode]
        if isinstance(selected_modes, str):
            selected_modes = [selected_modes]
        sources: list[BaseSource] = []
        seen_source_codes: set[str] = set()
        for selected_mode in selected_modes:
            for candidate in self.layers_for_discovery_mode(selected_mode):
                if candidate.code not in seen_source_codes:
                    seen_source_codes.add(candidate.code)
                    sources.append(candidate)
        if (query_params.get("enable_osm") or query_params.get("enableOsm") or any(
            str((cfg or {}).get("code") or "") == self.layer_j.code and (cfg or {}).get("enabled", True)
            for cfg in (source_configs or [])
        )) and self.layer_j.code not in seen_source_codes:
            seen_source_codes.add(self.layer_j.code)
            sources.insert(0, self.layer_j)

        for source in sources:
            if len(discovered) >= limit:
                break
            if not is_pakistan and source.code in pakistan_only_discovery:
                logger.info("waterfall_source_skipped", source=source.code, reason="country_not_supported")
                continue
            if source.code in guard.paused_codes:
                continue
            skip_reason = source_skip_reason(registry, source.code)
            if skip_reason:
                logger.info("waterfall_source_skipped", source=source.code, reason=skip_reason)
                if skip_reason == "registry_unavailable":
                    source_errors.append({
                        "source": source.code,
                        "status": 0,
                        "error": "Source controls could not be read; source not run",
                    })
                continue

            started = time.monotonic()
            try:
                batch = await source.discover(query_params)
                discovered.extend(batch)
                await guard.report_event(
                    source.code,
                    "SYNC_SUCCESS",
                    records_fetched=len(batch),
                    duration_ms=int((time.monotonic() - started) * 1000),
                )
            except httpx.HTTPStatusError as exc:
                record_call(source.code, "discovery", status_from_exception(exc))
                status = exc.response.status_code if exc.response is not None else 0
                retry_after = parse_retry_after_seconds(
                    exc.response.headers.get("retry-after") if exc.response is not None else None
                )
                await guard.handle_http_error(source.code, status, str(exc), retry_after_sec=retry_after)
                source_errors.append({
                    "source": source.code,
                    "status": status,
                    "error": sanitize_incident_text(str(exc)),
                })
                logger.warning("waterfall_discovery_http_error", source=source.code, status=status)
            except Exception as exc:
                record_call(source.code, "discovery", status_from_exception(exc))
                await guard.report_event(source.code, "SYNC_FAILED", summary=str(exc))
                source_errors.append({
                    "source": source.code,
                    "status": 0,
                    "error": sanitize_incident_text(str(exc)),
                })
                logger.warning("waterfall_discovery_layer_failed", source=source.code, error=str(exc))

        return discovered[:limit]

    @staticmethod
    def _b2b_credit_gate_reason(
        enriched: EnrichedCompany,
        *,
        icp_policy: Any = None,
    ) -> str | None:
        raw_data = enriched.raw_data or {}
        if raw_data.get("force_b2b_enrich"):
            return None
        if raw_data.get("website_team_snippets") or raw_data.get("chamber_representative"):
            return "free_dm_already_observed"
        if icp_policy is not None and getattr(icp_policy, "confirmed", False):
            from tools.evidence_shadow import build_shadow_decision

            org_id = str(raw_data.get("org_id") or "")
            shadow = build_shadow_decision(
                enriched.model_dump(mode="json"),
                org_id=org_id,
                policy=icp_policy,
            )
            outcome = ((shadow.get("decision") or {}).get("outcome") or "").upper()
            if outcome == "REJECTED":
                return "eligibility_rejected_before_b2b"
        return None

    async def enrich_company(
        self,
        company: RawCompany | EnrichedCompany,
        active_source_codes: set[str] | None = None,
        source_configs: list[dict[str, Any]] | None = None,
        include_job_signals: bool = False,
        icp_policy: Any = None,
    ) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        enriched = (
            company
            if isinstance(company, EnrichedCompany)
            else EnrichedCompany(**company.model_dump())
        )
        all_signals: list[BusinessSignal] = []
        guard = SourceGuard(org_id=str((enriched.raw_data or {}).get("org_id") or "") or None)
        registry = build_source_registry(source_configs)
        is_pakistan = country_search_code(enriched.country) == "pk"
        pakistan_only_enrichment = {"LAYER_B_REGISTRIES", "LAYER_C_CHAMBERS", "LAYER_D_SECP"}

        enrichment_layers: list[BaseSource] = [
            self.layer_g,
            self.layer_b,
            self.layer_d,
            self.layer_f,
            self.layer_i,
        ]
        if include_job_signals:
            enrichment_layers.insert(4, self.layer_h)
        for layer in enrichment_layers:
            if not is_pakistan and layer.code in pakistan_only_enrichment:
                logger.info("waterfall_enrich_skipped", source=layer.code, reason="country_not_supported")
                continue
            if active_source_codes is not None and layer.code not in active_source_codes:
                continue
            if layer.code in guard.paused_codes:
                continue
            skip_reason = source_skip_reason(registry, layer.code)
            # Social and job research call the search provider, so its controls apply to them.
            if not skip_reason and layer in (self.layer_f, self.layer_h):
                if source_skip_reason(registry, self.layer_e.code):
                    skip_reason = "search_source_blocked"
            if skip_reason:
                logger.info("waterfall_enrich_skipped", source=layer.code, reason=skip_reason)
                continue

            # Credit protection gate: never burn paid B2B credits (Apollo/Hunter) when a
            # free DM was already observed on the website/chamber or the company fails ICP.
            if layer.code == self.layer_i.code:
                b2b_skip = self._b2b_credit_gate_reason(enriched, icp_policy=icp_policy)
                if b2b_skip:
                    enriched.raw_data["b2b_skip_reason"] = b2b_skip
                    logger.info("waterfall_enrich_skipped", source=layer.code, reason=b2b_skip)
                    continue

            started = time.monotonic()
            try:
                enriched, signals = await layer.enrich(enriched)
                all_signals.extend(signals)
                await guard.report_event(
                    layer.code,
                    "SYNC_SUCCESS",
                    records_fetched=len(signals),
                    duration_ms=int((time.monotonic() - started) * 1000),
                )
            except httpx.HTTPStatusError as exc:
                record_call(layer.code, "research", status_from_exception(exc))
                enriched.raw_data.setdefault("failed_layers", []).append(layer.code)
                status = exc.response.status_code if exc.response is not None else 0
                retry_after = parse_retry_after_seconds(
                    exc.response.headers.get("retry-after") if exc.response is not None else None
                )
                if status in ACCESS_PAUSE_STATUSES:
                    await guard.handle_http_error(layer.code, status, str(exc), retry_after_sec=retry_after)
                else:
                    await guard.report_event(layer.code, "SYNC_FAILED", http_status=status, summary=str(exc))
            except Exception as exc:
                record_call(layer.code, "research", status_from_exception(exc))
                enriched.raw_data.setdefault("failed_layers", []).append(layer.code)
                await guard.report_event(layer.code, "SYNC_FAILED", summary=str(exc))
                logger.warning(
                    "waterfall_enrichment_layer_failed",
                    company=enriched.name,
                    source=layer.code,
                    error=str(exc),
                )

        return enriched, all_signals


class FieldWaterfallExecutor:
    """Per-field ordered provider waterfall with stop-criteria, budgets, and provenance logs."""

    @staticmethod
    def stop_criteria_met(stop_criteria: str, quality_status: str | None) -> bool:
        q = (quality_status or "").upper()
        if stop_criteria == "NON_EMPTY":
            return q not in ("", "EMPTY", "NONE")
        if stop_criteria == "LIKELY_VALID":
            return q in ("VERIFIED", "LIKELY_VALID")
        return q == "VERIFIED"

    async def run_field_waterfall(
        self,
        *,
        target_field: str,
        steps: list[dict[str, Any]],
        stop_criteria: str = "VERIFIED",
        max_credits: int = 50,
        current_value: Any = None,
        current_quality: str = "EMPTY",
        dry_run: bool = False,
        resolver: Any = None,
    ) -> dict[str, Any]:
        credits_used = 0
        winning_source: str | None = None
        final_value = current_value
        final_quality = current_quality
        logs: list[dict[str, Any]] = []

        if current_value and self.stop_criteria_met(stop_criteria, current_quality):
            return {
                "targetField": target_field,
                "value": final_value,
                "qualityStatus": final_quality,
                "winningSourceCode": None,
                "creditsUsed": 0,
                "logs": logs,
            }

        for step in sorted(steps, key=lambda s: int(s.get("order", 1))):
            source_code = str(step.get("sourceCode") or "")
            condition = str(step.get("condition") or "IF_MISSING")
            step_cost = max(0, int(step.get("costCredits", 1)))

            if condition == "IF_MISSING" and final_value:
                logs.append({"sourceCode": source_code, "status": "SKIPPED_CONDITION", "creditsUsed": 0})
                continue
            if condition == "IF_UNVERIFIED" and final_quality == "VERIFIED":
                logs.append({"sourceCode": source_code, "status": "SKIPPED_CONDITION", "creditsUsed": 0})
                break

            if credits_used + step_cost > max_credits:
                logs.append({
                    "sourceCode": source_code,
                    "status": "SKIPPED_BUDGET",
                    "creditsUsed": 0,
                    "failureReason": f"Max credits ({max_credits}) reached",
                })
                break

            try:
                res = await resolver(source_code, target_field) if resolver else {}
            except Exception as exc:
                logs.append({
                    "sourceCode": source_code,
                    "status": "FAILED",
                    "creditsUsed": 0,
                    "failureReason": str(exc)[:200],
                })
                continue

            val = res.get("value")
            qual = str(res.get("qualityStatus") or ("VERIFIED" if val else "UNVERIFIED"))
            if val:
                charged = 0 if dry_run else step_cost
                credits_used += charged
                final_value = val
                final_quality = qual
                winning_source = source_code
                logs.append({
                    "sourceCode": source_code,
                    "status": "HIT",
                    "qualityStatus": qual,
                    "creditsUsed": charged,
                })
                if self.stop_criteria_met(stop_criteria, qual):
                    break
            else:
                logs.append({
                    "sourceCode": source_code,
                    "status": "MISS",
                    "qualityStatus": qual,
                    "creditsUsed": 0,
                    "failureReason": res.get("failureReason") or "No match returned",
                })

        return {
            "targetField": target_field,
            "value": final_value,
            "qualityStatus": final_quality,
            "winningSourceCode": winning_source,
            "creditsUsed": credits_used,
            "logs": logs,
        }
