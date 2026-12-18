from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from agents.base import BaseAgent
from models.company import IdentityResult
from models.enums import AgentStage, JobStatus
from tools.db import DatabaseClient
from config import is_feature_enabled
from tools.domain_resolver import (
    SOURCE_PROVIDED_WEBSITE_SOURCES,
    extract_email_domain_candidate,
    resolve_official_domain,
)
from tools.identity_matcher import (
    extract_domain,
    identity_domain,
    names_compatible,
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

    @staticmethod
    def _socials(company: dict[str, Any]) -> set[str]:
        keys = (
            ("linkedin_url", "linkedinUrl"),
            ("facebook_url", "facebookUrl"),
            ("instagram_url", "instagramUrl"),
        )
        return {
            url
            for url in (normalize_social_url(company.get(a) or company.get(b)) for a, b in keys)
            if url
        }

    def _find_match(
        self,
        candidate: dict[str, Any],
        known_records: list[dict[str, Any]],
    ) -> tuple[dict[str, Any] | None, str | None, float]:
        """A record that IS the same business: safe to merge without a person looking.

        Same tax/registration number, same own domain with a compatible name, or the
        same full name in the same city with no identifier that disagrees.
        """
        cand_domain = identity_domain(candidate.get("domain") or candidate.get("website"))
        cand_name = candidate.get("name") or ""
        cand_city = (candidate.get("city") or "").strip().lower()

        for existing in known_records:
            ex_domain = identity_domain(existing.get("domain") or existing.get("website"))
            numbers_conflict = False
            for key in ("ntn", "secp_id"):
                mine = (candidate.get(key) or "").strip().lower()
                theirs = (existing.get(key) or "").strip().lower()
                if mine and theirs:
                    if mine == theirs:
                        return existing, key, 1.0
                    numbers_conflict = True
            if numbers_conflict:
                continue

            if cand_domain and ex_domain:
                if cand_domain == ex_domain and names_compatible(cand_name, existing.get("name"), cand_domain):
                    return existing, "domain", 1.0
                if cand_domain != ex_domain:
                    continue

            name = normalize_name(cand_name)
            ex_city = (existing.get("city") or "").strip().lower()
            same_city = not cand_city or not ex_city or cand_city == ex_city
            if name and same_city and name == normalize_name(existing.get("name")):
                return existing, "name_city", 1.0

        return None, None, 0.0

    def _find_possible_match(
        self,
        candidate: dict[str, Any],
        known_records: list[dict[str, Any]],
    ) -> tuple[dict[str, Any] | None, str | None, float]:
        """A record that MIGHT be the same business. Reported for review, never merged."""
        cand_phone = normalize_phone(candidate.get("main_phone") or candidate.get("mainPhone"))
        cand_socials = self._socials(candidate)
        cand_city = (candidate.get("city") or "").strip().lower()

        for existing in known_records:
            ex_phone = normalize_phone(existing.get("main_phone") or existing.get("mainPhone"))
            if cand_phone and cand_phone == ex_phone:
                return existing, "phone", 0.6
            if cand_socials & self._socials(existing):
                return existing, "social_url", 0.6
            ratio = similarity_ratio(candidate.get("name"), existing.get("name"))
            ex_city = (existing.get("city") or "").strip().lower()
            if ratio >= 0.85 and (not cand_city or not ex_city or cand_city == ex_city):
                return existing, "similar_name", round(ratio, 3)

        return None, None, 0.0

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        org_id = state.get("org_id") or ""
        raw_companies = list(state.get("raw_companies") or state.get("discovered_companies") or [])
        existing_db = self.db.get_existing_companies(org_id) if org_id else []

        deduplicated: list[dict[str, Any]] = []
        identity_results: list[dict[str, Any]] = []
        skipped_duplicates = 0
        possible_duplicates: list[dict[str, Any]] = []
        domain_review_queue: list[dict[str, Any]] = []

        for cand in raw_companies:
            item = dict(cand)
            item["normalized_name"] = item.get("normalized_name") or normalize_name(item.get("name"))
            item["domain"] = item.get("domain") or extract_domain(item.get("website"))
            if item.get("main_phone"):
                item["main_phone"] = normalize_phone(item["main_phone"]) or item["main_phone"]

            l0_enabled = is_feature_enabled("EXTRACT_L0_DOMAIN_FIX")
            should_resolve = item.get("primary_source") in SOURCE_PROVIDED_WEBSITE_SOURCES or (
                l0_enabled and extract_email_domain_candidate(item) is not None
            )
            if should_resolve:
                resolution = await resolve_official_domain(item, org_id=org_id)
                raw_data = dict(item.get("raw_data") or {})
                raw_data["domain_resolution"] = resolution
                item["raw_data"] = raw_data
                candidates = resolution.get("candidate_scores") or []
                candidate_domain = candidates[0].get("candidate_domain") if candidates else None
                domain_review_queue.append(
                    {
                        "company_name": item.get("name", ""),
                        "source": item.get("primary_source"),
                        "source_url": item.get("source_url"),
                        "status": resolution.get("status", "UNKNOWN"),
                        "candidate_scores": candidates,
                        "reasons": resolution.get("reasons", []),
                        "approval_status": "PENDING_REVIEW",
                    }
                )
                res_status = resolution.get("status")
                if l0_enabled:
                    if res_status == "UNVERIFIED_FETCH_FAILED":
                        item["raw_data"]["domain_status"] = "UNVERIFIED_FETCH_FAILED"
                    elif res_status not in {"VERIFIED", "PASS"}:
                        item["raw_data"]["source_website_candidate"] = item.get("website") or candidate_domain
                        item["website"] = None
                        item["domain"] = None
                elif res_status != "PASS":
                    item["raw_data"]["source_website_candidate"] = item.get("website") or candidate_domain
                    item["website"] = None
                    item["domain"] = None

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

            if db_match is None:
                maybe, why, score = self._find_possible_match(item, [*deduplicated, *existing_db])
                if maybe is not None:
                    possible_duplicates.append(
                        {"name": item.get("name"), "looks_like": maybe.get("name"), "reason": why, "score": score}
                    )

            item["_company_key"] = self._company_key(item)
            deduplicated.append(item)
            identity_results.append(
                IdentityResult(
                    company_key=item["_company_key"],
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
            "possible_duplicates": possible_duplicates[:25],
            "domain_review_count": len(domain_review_queue),
            "domain_review_queue": domain_review_queue,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "deduplicated_companies": deduplicated,
            "resolved_identities": identity_results,
            "identity_results": identity_results,
            "domain_review_queue": domain_review_queue,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
