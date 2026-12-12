import asyncio, json, sys, time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2]))
from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.eligibility import IcpPolicy, ClaimRecord, evaluate_company_fit, evaluate_eligibility
from tools.run_context import run_scope


class MemoryCache:
    def __init__(self): self.values = {}
    def get(self, namespace, key, *_args, **_kwargs): return self.values.get((namespace, key))
    def set(self, namespace, key, value, **_kwargs): self.values[(namespace, key)] = value


class MemoryRateLimiter:
    async def acquire(self, *_args, **_kwargs): return None


URLS = [
    ("Fusion Beverages", "https://fusionbeverages.com.pk/"),
    ("National Foods", "https://www.nationalfoods.com/"),
    ("Shan Foods", "https://www.shanfoods.com/"),
    ("Tapal Tea", "https://www.tapaltea.com/"),
]


async def main():
    policy_path = Path(__file__).with_name("2026-12-12_karachi_fmcg_icp_v2.json")
    policy_payload = json.loads(policy_path.read_text(encoding="utf-8"))
    policy = IcpPolicy.model_validate({k: policy_payload[k] for k in (
        "id", "version", "confirmed", "cities", "industries", "business_types",
        "target_services", "operational_terms", "min_employees", "max_employees",
        "named_person_required", "target_roles")})
    source = WebsiteAnalyzerSource(cache=MemoryCache(), rate_limiter=MemoryRateLimiter())
    rows, crawl_outcomes, started = [], [], time.perf_counter()
    with run_scope("real-company-fit-pilot-v2") as ledger:
        for idx, (name, url) in enumerate(URLS, 1):
            domain = url.split("//", 1)[1].split("/", 1)[0]
            company = EnrichedCompany(id=f"v2-{idx}", name=name, normalized_name=name.lower(),
                                      domain=domain, website=url, source_url=url,
                                      raw_data={"org_id": "real-company-fit-pilot-v2"})
            try:
                company, _ = await source.enrich(company, contact_extraction=False, allow_llm=False)
                claims = [ClaimRecord.model_validate(item) for item in company.raw_data.get("evidence_claims", [])]
                # Crawl retrieval timestamps are authoritative. Decide only
                # after the fetch so a fresh claim is never treated as future
                # evidence by the harness.
                decision_now = datetime.now(timezone.utc)
                decision = evaluate_eligibility(org_id="real-company-fit-pilot-v2", company_id=company.id,
                    claims=claims, policy=policy, exclusion_checked=True, now=decision_now)
                fit = evaluate_company_fit(decision)
                contacts, contact_claims, contact_issues, contact_pages = [], [], [], 0
                fit_crawl = company.raw_data.get("website_crawl") or {}
                fit_not_read = fit_crawl.get("not_read", []) if isinstance(fit_crawl, dict) else []
                crawl_outcomes.extend(str(item.get("outcome")) for item in fit_not_read if isinstance(item, dict))
                if fit["contact_extraction_allowed"]:
                    company, _ = await source.enrich(company, contact_extraction=True, allow_llm=False)
                    contacts = company.raw_data.get("website_contacts", [])
                    contact_claims = company.raw_data.get("website_claims", [])
                    contact_issues = company.raw_data.get("website_claim_issues", [])
                    crawl = company.raw_data.get("website_crawl") or {}
                    contact_pages = len(crawl.get("pages", [])) if isinstance(crawl, dict) else 0
                    contact_not_read = crawl.get("not_read", []) if isinstance(crawl, dict) else []
                    crawl_outcomes.extend(str(item.get("outcome")) for item in contact_not_read if isinstance(item, dict))
                crawl = company.raw_data.get("website_crawl") or {}
                pages_read = contact_pages or (len(crawl.get("pages", [])) if isinstance(crawl, dict) else 0)
                rows.append({"company_name": name, "source_url": url, "resolved_domain": company.domain,
                    "domain_status": "UNKNOWN", "company_fit": fit, "eligibility_outcome": decision.outcome,
                    "contact_extraction_allowed": bool(fit["contact_extraction_allowed"]), "contacts": contacts,
                    "claims": contact_claims if fit["contact_extraction_allowed"] else company.raw_data.get("evidence_claims", []),
                    "website_claim_issues": contact_issues if fit["contact_extraction_allowed"] else company.raw_data.get("website_claim_issues", []),
                    "pages_read": pages_read,
                    "crawl_not_read": fit_not_read})
                print(name, fit["status"], bool(fit["contact_extraction_allowed"]), "claims", len(claims), "contacts", len(contacts), flush=True)
            except Exception as exc:
                rows.append({"company_name": name, "source_url": url, "resolved_domain": domain,
                    "domain_status": "UNKNOWN", "company_fit": {"status": "NEEDS_EVIDENCE", "contact_extraction_allowed": False, "rules": []},
                    "eligibility_outcome": "NEEDS_EVIDENCE", "contact_extraction_allowed": False, "contacts": [], "claims": [],
                    "website_claim_issues": [{"reason": type(exc).__name__}], "pages_read": 0,
                    "crawl_not_read": []})
                print(name, "ERROR", type(exc).__name__, str(exc)[:120], flush=True)
        elapsed = time.perf_counter() - started
        error_outcomes = {"NETWORK_ERROR", "HTTP_ERROR", "NOT_FOUND", "LOGIN_REQUIRED", "TIME_BUDGET", "CIRCUIT_OPEN"}
        out = {"variant": "karachi_fmcg_icp_v2", "policy": policy_payload,
            "run_metrics": {"batch_seconds": round(elapsed, 3), "paid_provider_calls": 0, "gemini_calls": 0,
                "gemini_daily_cap": 0, "source_errors": sum(item in error_outcomes for item in crawl_outcomes),
                "rate_limited": sum(item == "RATE_LIMITED" for item in crawl_outcomes),
                "robots_denied": sum(item == "ROBOTS_DISALLOWED" for item in crawl_outcomes),
                "blocked": sum(item in {"BLOCKED", "POLICY_BLOCKED", "OFFICIAL_HOST_REDIRECT", "OFF_SITE_REDIRECT"} for item in crawl_outcomes),
                "crawl_outcomes": crawl_outcomes,
                "provider_ledger": ledger}, "companies": rows}
        out_path = Path(__file__).with_name("2026-12-12_fmcg_v2_campaign_results.json")
        out_path.write_text(json.dumps(out, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        print("SUMMARY", json.dumps({"batch_seconds": round(elapsed, 3),
            "pass": sum(r.get("company_fit", {}).get("status") == "PASS" for r in rows),
            "contacts": sum(len(r.get("contacts", [])) for r in rows),
            "claims": sum(len(r.get("claims", [])) for r in rows), "ledger": ledger}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
