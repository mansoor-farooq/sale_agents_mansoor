from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from agents.base import BaseAgent
from models.company import IdentityResult
from models.enums import AgentStage, JobStatus
from tools.db import DatabaseClient
from tools.identity_matcher import (
    extract_domain,
    normalize_name,
    normalize_phone,
    normalize_social_url,
    similarity_ratio,
)


class IdentityResolutionAgent(BaseAgent):
    """A2: Deduplicates companies BEFORE expensive research (Rule 5)."""

    name = "identity_resolve"
    stage = AgentStage.IDENTITY_RESOLUTION

    def __init__(self, db: DatabaseClient | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.db = db or DatabaseClient()

    @staticmethod
    def _company_key(company: dict[str, Any]) -> str:
        return (
            company.get("domain")
            or company.get("ntn")
            or normalize_name(company.get("name"))
            or company.get("name", "unknown")
        ).lower()

    def _find_match(
        self,
        candidate: dict[str, Any],
        known_records: list[dict[str, Any]],
    ) -> tuple[dict[str, Any] | None, str | None, float]:
        cand_domain = extract_domain(candidate.get("domain") or candidate.get("website"))
        cand_ntn = (candidate.get("ntn") or "").strip().lower()
        cand_secp = (candidate.get("secp_id") or "").strip().lower()
        cand_phone = normalize_phone(candidate.get("main_phone") or candidate.get("mainPhone"))
        cand_socials = {
            s
            for s in (
                normalize_social_url(candidate.get("linkedin_url") or candidate.get("linkedinUrl")),
                normalize_social_url(candidate.get("facebook_url") or candidate.get("facebookUrl")),
                normalize_social_url(candidate.get("instagram_url") or candidate.get("instagramUrl")),
            )
            if s
        }
        cand_name = candidate.get("name") or ""
        cand_city = (candidate.get("city") or "").strip().lower()

        for existing in known_records:
            ex_domain = extract_domain(existing.get("domain") or existing.get("website"))
            if cand_domain and ex_domain and cand_domain == ex_domain:
                return existing, "domain", 1.0

            ex_ntn = (existing.get("ntn") or "").strip().lower()
            if cand_ntn and ex_ntn and cand_ntn == ex_ntn:
                return existing, "ntn", 1.0

            ex_secp = (existing.get("secp_id") or "").strip().lower()
            if cand_secp and ex_secp and cand_secp == ex_secp:
                return existing, "secp_id", 1.0

            ex_phone = normalize_phone(existing.get("main_phone") or existing.get("mainPhone"))
            if cand_phone and ex_phone and cand_phone == ex_phone:
                return existing, "phone", 0.95

            ex_socials = {
                s
                for s in (
                    normalize_social_url(existing.get("linkedin_url") or existing.get("linkedinUrl")),
                    normalize_social_url(existing.get("facebook_url") or existing.get("facebookUrl")),
                    normalize_social_url(existing.get("instagram_url") or existing.get("instagramUrl")),
                )
                if s
            }
            if cand_socials and ex_socials and (cand_socials & ex_socials):
                return existing, "social_url", 0.92

            ratio = similarity_ratio(cand_name, existing.get("name"))
            ex_city = (existing.get("city") or "").strip().lower()
            same_city = not cand_city or not ex_city or cand_city == ex_city
            if ratio >= 0.85 and same_city:
                return existing, "fuzzy_name_city", round(ratio, 3)

        return None, None, 0.0

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        org_id = state.get("org_id") or ""
        raw_companies = list(state.get("raw_companies") or state.get("discovered_companies") or [])
        existing_db = self.db.get_existing_companies(org_id) if org_id else []

        deduplicated: list[dict[str, Any]] = []
        identity_results: list[dict[str, Any]] = []
        skipped_duplicates = 0

        for cand in raw_companies:
            item = dict(cand)
            item["normalized_name"] = item.get("normalized_name") or normalize_name(item.get("name"))
            item["domain"] = item.get("domain") or extract_domain(item.get("website"))
            if item.get("main_phone"):
                item["main_phone"] = normalize_phone(item["main_phone"]) or item["main_phone"]

            # 1. Check intra-batch duplicates first
            batch_match, batch_reason, batch_conf = self._find_match(item, deduplicated)
            if batch_match is not None:
                skipped_duplicates += 1
                merged_urls = list(
                    dict.fromkeys([*(batch_match.get("source_urls") or []), *(item.get("source_urls") or [])])
                )
                batch_match["source_urls"] = merged_urls
                identity_results.append(
                    IdentityResult(
                        company_key=self._company_key(item),
                        company_name=item.get("name", ""),
                        is_duplicate=True,
                        duplicate_of=self._company_key(batch_match),
                        match_reason=batch_reason,
                        match_confidence=batch_conf,
                        merged_sources=merged_urls,
                    ).model_dump(mode="json")
                )
                continue

            # 2. Check existing DB companies (for enrichment/re-use, still keeps company in pipeline with id attached)
            db_match, db_reason, db_conf = self._find_match(item, existing_db)
            if db_match is not None:
                item["id"] = str(db_match["id"])
                if db_match.get("lastResearchedAt") and not item.get("last_researched_at"):
                    item["last_researched_at"] = db_match["lastResearchedAt"]

            deduplicated.append(item)
            identity_results.append(
                IdentityResult(
                    company_key=self._company_key(item),
                    company_name=item.get("name", ""),
                    matched_existing_id=item.get("id"),
                    is_duplicate=False,
                    match_reason=db_reason,
                    match_confidence=db_conf,
                    merged_sources=list(item.get("source_urls") or []),
                ).model_dump(mode="json")
            )

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "input_count": len(raw_companies),
            "unique_count": len(deduplicated),
            "skipped_duplicates": skipped_duplicates,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "deduplicated_companies": deduplicated,
            "resolved_identities": identity_results,
            "identity_results": identity_results,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
