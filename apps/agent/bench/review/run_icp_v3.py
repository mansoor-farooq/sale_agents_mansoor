"""Free-only Karachi FMCG v3 pilot (no DB writes, paid providers, or Gemini)."""

from __future__ import annotations

import asyncio
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2]))

from agents.a5_dm_finder import DecisionMakerFinderAgent
from agents.a7_verification import VerificationAgent
from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.cache_manager import CacheManager
from tools.claims import ClaimRecord
from tools.eligibility import IcpPolicy, evaluate_company_fit, evaluate_eligibility
from tools.rate_limiter import RateLimiter
from tools.run_context import run_scope


class MemoryCache:
    def __init__(self) -> None:
        self.values: dict[tuple[str, str], object] = {}

    def get(self, namespace: str, key: str, *_args, **_kwargs):
        return self.values.get((namespace, key))

    def set(self, namespace: str, key: str, value, **_kwargs) -> None:
        self.values[(namespace, key)] = value


class MemoryRateLimiter:
    async def acquire(self, *_args, **_kwargs) -> None:
        return None


CANDIDATES = [
    ("Fusion Beverages", "https://fusionbeverages.com.pk/", "official"),
    ("National Foods (parked)", "https://www.nationalfoods.com/", "parked"),
    ("Shan Foods", "https://www.shanfoods.com/", "official"),
    ("Tapal Tea", "https://www.tapaltea.com/", "official"),
    ("National Foods (live candidate)", "https://www.nfoods.com/", "live_candidate"),
]


def _policy(payload: dict) -> IcpPolicy:
    fields = (
        "id", "version", "confirmed", "cities", "industries", "business_types",
        "target_services", "operational_terms", "min_employees", "max_employees",
        "named_person_required", "target_roles",
    )
    return IcpPolicy.model_validate({key: payload[key] for key in fields})


def _crawl_outcomes(company: EnrichedCompany) -> list[str]:
    crawl = company.raw_data.get("website_crawl") or {}
    not_read = crawl.get("not_read", []) if isinstance(crawl, dict) else []
    return [str(item.get("outcome")) for item in not_read if isinstance(item, dict)]


def _pages_read_urls(crawl: object) -> list[str]:
    """Read the crawler's authoritative pages_read summary key.

    A small legacy fallback keeps old fixture summaries readable without
    changing the crawler contract or inventing page counts.
    """
    if not isinstance(crawl, dict):
        return []
    pages_read = crawl.get("pages_read")
    if isinstance(pages_read, list):
        return [str(url) for url in pages_read if str(url).strip()]
    legacy_pages = crawl.get("pages")
    if isinstance(legacy_pages, list):
        return [str(url) for url in legacy_pages if str(url).strip()]
    return []


async def _a5_a7(company: EnrichedCompany) -> dict:
    comp = company.model_dump(mode="json")
    comp["_company_key"] = company.id or (company.domain or company.name).lower()
    state = {
        "enriched_companies": [comp],
        "config": {"free_only": True, "require_80_accuracy": False},
        "opportunities_by_company": {},
    }
    a5 = await DecisionMakerFinderAgent()._aexecute(state)
    a7 = await VerificationAgent(
        cache=CacheManager(redis_url=""),
        rate_limiter=RateLimiter(redis_url=""),
    )._aexecute({**state, **a5})
    return {
        "decision_makers": a5.get("decision_makers_by_company", {}).get(comp["_company_key"], []),
        "a5_stage": a5.get("stage_results", {}).get("dm_finder", {}),
        "verification_results": a7.get("verification_results", []),
        "a7_stage": a7.get("stage_results", {}).get("verification", {}),
    }


async def main() -> None:
    base = Path(__file__).parent
    policy_payload = json.loads((base / "2026-12-12_karachi_fmcg_icp_v3.json").read_text(encoding="utf-8"))
    policy = _policy(policy_payload)
    source = WebsiteAnalyzerSource(cache=MemoryCache(), rate_limiter=MemoryRateLimiter())
    rows: list[dict] = []
    outcomes: list[str] = []
    started = time.perf_counter()
    with run_scope("real-company-fit-pilot-v3") as ledger:
        for index, (name, url, candidate_type) in enumerate(CANDIDATES, 1):
            domain = url.split("//", 1)[1].split("/", 1)[0]
            company = EnrichedCompany(
                id=f"v3-{index}", name=name, normalized_name=name.lower(), domain=domain,
                website=url, source_url=url, raw_data={"org_id": "real-company-fit-pilot-v3"},
            )
            row: dict = {
                "company_name": name, "source_url": url, "candidate_type": candidate_type,
                "resolved_domain": domain, "domain_status": "UNKNOWN",
                "contact_extraction_allowed": False, "contacts": [],
                "a5_decision_makers": [], "a7_verification_results": [],
            }
            try:
                company, _ = await source.enrich(company, contact_extraction=False, allow_llm=False)
                claims = [ClaimRecord.model_validate(item) for item in company.raw_data.get("evidence_claims", [])]
                decision_now = datetime.now(timezone.utc)
                decision = evaluate_eligibility(
                    org_id="real-company-fit-pilot-v3", company_id=company.id,
                    claims=claims, policy=policy, exclusion_checked=True, now=decision_now,
                )
                fit = evaluate_company_fit(decision)
                row.update({
                    "company_fit": fit, "eligibility_outcome": decision.outcome,
                    "claims": company.raw_data.get("evidence_claims", []),
                    "website_claim_issues": company.raw_data.get("website_claim_issues", []),
                    "pages_read": len(_pages_read_urls(company.raw_data.get("website_crawl"))),
                    "crawl_not_read": (company.raw_data.get("website_crawl") or {}).get("not_read", []),
                    "observed_claim_fields": sorted({claim.field for claim in claims}),
                })
                outcomes.extend(_crawl_outcomes(company))
                if fit["contact_extraction_allowed"]:
                    company, _ = await source.enrich(company, contact_extraction=True, allow_llm=False)
                    row["contacts"] = company.raw_data.get("website_contacts", [])
                    row["claims"] = company.raw_data.get("website_claims", [])
                    row["website_claim_issues"] = company.raw_data.get("website_claim_issues", [])
                    row["pages_read"] = len(_pages_read_urls(company.raw_data.get("website_crawl")))
                    row["crawl_not_read"] = (company.raw_data.get("website_crawl") or {}).get("not_read", [])
                    outcomes.extend(_crawl_outcomes(company))
                    row["contact_extraction_allowed"] = True
                    a5_a7 = await _a5_a7(company)
                    row["a5_decision_makers"] = a5_a7["decision_makers"]
                    row["a5_stage"] = a5_a7["a5_stage"]
                    row["a7_verification_results"] = a5_a7["verification_results"]
                    row["a7_stage"] = a5_a7["a7_stage"]
                print(name, fit["status"], "contacts", len(row["contacts"]), "A5", len(row["a5_decision_makers"]), "A7", len(row["a7_verification_results"]), flush=True)
            except Exception as exc:
                row.update({
                    "company_fit": {"status": "NEEDS_EVIDENCE", "contact_extraction_allowed": False, "rules": []},
                    "eligibility_outcome": "NEEDS_EVIDENCE", "error": type(exc).__name__,
                })
                print(name, "ERROR", type(exc).__name__, str(exc)[:120], flush=True)
            rows.append(row)

        elapsed = time.perf_counter() - started
        error_outcomes = {"NETWORK_ERROR", "HTTP_ERROR", "NOT_FOUND", "LOGIN_REQUIRED", "TIME_BUDGET", "CIRCUIT_OPEN", "UNSUPPORTED_CONTENT"}
        out = {
            "variant": "karachi_fmcg_icp_v3", "policy": policy_payload,
            "run_metrics": {
                "batch_seconds": round(elapsed, 3), "paid_provider_calls": 0, "gemini_calls": 0,
                "gemini_daily_cap": 0, "source_errors": sum(item in error_outcomes for item in outcomes),
                "rate_limited": sum(item == "RATE_LIMITED" for item in outcomes),
                "robots_denied": sum(item == "ROBOTS_DISALLOWED" for item in outcomes),
                "blocked": sum(item in {"BLOCKED", "POLICY_BLOCKED", "OFFICIAL_HOST_REDIRECT", "OFF_SITE_REDIRECT"} for item in outcomes),
                "crawl_outcomes": outcomes, "a5_named_decision_makers": sum(bool(r.get("a5_decision_makers")) for r in rows),
                "a7_emails_checked": sum(len(r.get("a7_verification_results", [])) for r in rows),
                "provider_ledger": ledger,
            },
            "companies": rows,
        }
        (base / "2026-12-12_fmcg_v3_campaign_results.json").write_text(json.dumps(out, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        inspection = [{
            "company_name": row["company_name"], "source_url": row["source_url"],
            "candidate_type": row["candidate_type"], "resolved_domain": row["resolved_domain"],
            "pages_read": row.get("pages_read", 0), "crawl_not_read": row.get("crawl_not_read", []),
            "text_available": bool(row.get("pages_read", 0) or row.get("claims")),
            "error": row.get("error"),
        } for row in rows]
        (base / "2026-12-12_fmcg_v3_page_inspection.json").write_text(json.dumps(inspection, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        print("SUMMARY", json.dumps({
            "batch_seconds": round(elapsed, 3), "pass": sum(r.get("company_fit", {}).get("status") == "PASS" for r in rows),
            "contacts": sum(len(r.get("contacts", [])) for r in rows), "a5": sum(len(r.get("a5_decision_makers", [])) for r in rows),
            "a7": sum(len(r.get("a7_verification_results", [])) for r in rows), "ledger": ledger,
        }, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
