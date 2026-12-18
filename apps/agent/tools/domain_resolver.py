from __future__ import annotations

import asyncio
import json
import re
from typing import Any
from urllib.parse import urlparse

from bs4 import BeautifulSoup
from config import is_feature_enabled

from tools.cache_manager import CacheManager
from tools.crawl_policy import CrawlPolicy, check_url
from tools.identity_matcher import extract_domain, normalize_name, normalize_phone
from tools.lead_quality import NON_COMPANY_DOMAINS
from tools.page_facts import is_disallowed_company_domain
from tools.rate_limiter import RateLimiter
from tools.scraper import OK, ScrapedPage


SOURCE_PROVIDED_WEBSITE_SOURCES = frozenset(
    {
        "LAYER_B_REGISTRIES",
        "LAYER_C_CHAMBERS",
        "LAYER_D_SECP",
        "LAYER_J_OSM",
        "LAYER_L_WIKIDATA",
    }
)
_NON_COMPANY_DOMAINS = NON_COMPANY_DOMAINS | frozenset(
    {
        "alibaba.com",
        "daraz.pk",
        "facebook.com",
        "fb.com",
        "instagram.com",
        "linkedin.com",
        "tiktok.com",
        "twitter.com",
        "x.com",
        "youtube.com",
    }
)
_DEFAULT_CACHE = CacheManager()
_DEFAULT_RATE_LIMITER = RateLimiter()
_TRANSIENT_FETCH_OUTCOMES = frozenset({"NETWORK_ERROR", "HTTP_ERROR", "RATE_LIMITED", "TIMEOUT"})

FREE_EMAIL_DOMAINS = frozenset(
    {
        "gmail.com",
        "googlemail.com",
        "yahoo.com",
        "yahoo.co.uk",
        "ymail.com",
        "outlook.com",
        "hotmail.com",
        "live.com",
        "msn.com",
        "icloud.com",
        "me.com",
        "mac.com",
        "aol.com",
        "protonmail.com",
        "proton.me",
        "zoho.com",
        "mail.com",
        "gmx.com",
    }
)


def extract_email_domain_candidate(company: dict[str, Any]) -> str | None:
    """Return a candidate URL from the lead's observed public email, excluding free-mail providers."""
    l0_enabled = is_feature_enabled("EXTRACT_L0_DOMAIN_FIX")
    raw_emails: list[str] = []
    if company.get("email"):
        raw_emails.append(str(company["email"]))
    if l0_enabled:
        for key in ("main_email", "mainEmail"):
            if company.get(key):
                raw_emails.append(str(company[key]))
    if isinstance(company.get("emails"), list):
        raw_emails.extend(str(e) for e in company["emails"] if e)
    for raw in raw_emails:
        email = raw.strip().casefold()
        if "@" not in email:
            continue
        host_part = email.split("@", 1)[1].strip()
        domain = host_part.removeprefix("www.") if l0_enabled else host_part.lstrip("www.")
        if not domain or "." not in domain:
            continue
        if _matches_host(domain, FREE_EMAIL_DOMAINS) or _matches_host(domain, _NON_COMPANY_DOMAINS):
            continue
        return f"https://{domain}"
    return None


def _matches_host(host: str, domains: frozenset[str]) -> bool:
    return any(host == domain or host.endswith(f".{domain}") for domain in domains)


def _page_names(page: ScrapedPage) -> dict[str, str]:
    names: dict[str, str] = {}
    if page.title.strip():
        names["title"] = page.title.strip()
    soup = BeautifulSoup(page.raw_html or "", "html.parser")
    og_name = soup.find("meta", property="og:site_name")
    if og_name and str(og_name.get("content") or "").strip():
        names["og_site_name"] = str(og_name.get("content")).strip()

    def visit(value: Any) -> None:
        if isinstance(value, list):
            for child in value:
                visit(child)
        elif isinstance(value, dict):
            raw_type = value.get("@type")
            types = raw_type if isinstance(raw_type, list) else [raw_type]
            if any(str(item).casefold() in {"organization", "corporation", "localbusiness"} for item in types):
                name = value.get("name")
                if isinstance(name, str) and name.strip():
                    names.setdefault("jsonld_organization", name.strip())
            for child in value.values():
                if isinstance(child, (dict, list)):
                    visit(child)

    for script in soup.find_all("script", attrs={"type": re.compile(r"ld\+json", re.I)}):
        try:
            visit(json.loads(script.string or script.get_text() or ""))
        except (TypeError, ValueError, json.JSONDecodeError):
            continue
    return names


def _name_match(company_name: str, observed_name: str) -> bool:
    expected = normalize_name(company_name)
    observed = normalize_name(observed_name)
    if not expected or not observed:
        return False
    if expected == observed or expected in observed or observed in expected:
        return True
    expected_words = {word for word in expected.split() if len(word) >= 4}
    observed_words = {word for word in observed.split() if len(word) >= 4}
    return bool(expected_words & observed_words)


def _compact(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.casefold())


def _candidate_result(
    *,
    status: str,
    candidate_url: str | None,
    candidate_domain: str | None,
    score: int,
    signals: list[dict[str, Any]],
    reasons: list[str],
    official_domain: str | None = None,
) -> dict[str, Any]:
    return {
        "status": status,
        "candidate_url": candidate_url,
        "candidate_domain": candidate_domain,
        "official_domain": official_domain,
        "score": score,
        "signals": signals,
        "reasons": reasons,
        "approval_status": "REVIEW_REQUIRED",
        "review_required": True,
    }


def score_domain_candidate(company: dict[str, Any], candidate_url: str, page: ScrapedPage) -> dict[str, Any]:
    """Score one source-provided website using only evidence present on that page."""
    l0_enabled = is_feature_enabled("EXTRACT_L0_DOMAIN_FIX")
    candidate_domain = extract_domain(candidate_url)
    if not candidate_domain:
        return _candidate_result(
            status="REJECTED", candidate_url=candidate_url, candidate_domain=None,
            score=0, signals=[], reasons=["invalid_candidate_url"],
        )
    email_cand_url = extract_email_domain_candidate(company) if l0_enabled else None
    email_cand_domain = extract_domain(email_cand_url) if email_cand_url else None
    has_email_candidate = bool(email_cand_domain and email_cand_domain == candidate_domain)
    if str(company.get("primary_source") or "") not in SOURCE_PROVIDED_WEBSITE_SOURCES and not has_email_candidate:
        return _candidate_result(
            status="UNKNOWN", candidate_url=candidate_url, candidate_domain=candidate_domain,
            score=0,
            signals=[{"code": "source_provided_website", "matched": False, "points": 0, "evidence": None}],
            reasons=["source_not_allowed_for_domain_candidate"],
        )
    if l0_enabled and page.outcome in _TRANSIENT_FETCH_OUTCOMES:
        return _candidate_result(
            status="UNVERIFIED_FETCH_FAILED",
            candidate_url=candidate_url,
            candidate_domain=candidate_domain,
            score=0,
            signals=[],
            reasons=[f"transient_fetch_failed:{page.outcome}"],
        )
    if (
        _matches_host(candidate_domain, _NON_COMPANY_DOMAINS)
        or is_disallowed_company_domain(candidate_url)
        or re.search(r"(^|\.)[^.]*jobs?\.[^.]+$", candidate_domain)
    ):
        return _candidate_result(
            status="REJECTED", candidate_url=candidate_url, candidate_domain=candidate_domain,
            score=0,
            signals=[{"code": "non_company_domain", "matched": True, "points": 0, "evidence": candidate_domain}],
            reasons=["directory_social_job_or_marketplace_domain"],
        )
    policy, policy_reason = check_url(candidate_url)
    if policy is not CrawlPolicy.ALLOWED_AUTOMATED:
        return _candidate_result(
            status="REJECTED" if policy is CrawlPolicy.MANUAL_OR_LICENSED_ONLY else "UNKNOWN",
            candidate_url=candidate_url, candidate_domain=candidate_domain, score=0,
            signals=[{"code": "crawl_policy", "matched": False, "points": 0, "evidence": policy_reason}],
            reasons=[policy_reason or "candidate_not_allowed_by_crawl_policy"],
        )
    if page.outcome != OK:
        return _candidate_result(
            status="UNKNOWN", candidate_url=candidate_url, candidate_domain=candidate_domain,
            score=0,
            signals=[{"code": "page_fetch", "matched": False, "points": 0, "evidence": page.outcome}],
            reasons=[f"page_fetch_{str(page.outcome).casefold()}"],
        )

    signals: list[dict[str, Any]] = []
    reasons: list[str] = []
    points = 0
    names = _page_names(page)
    name_points = {"title": 15, "og_site_name": 20, "jsonld_organization": 20}
    name_matched = False
    for field, weight in name_points.items():
        value = names.get(field, "")
        matched = bool(value and _name_match(str(company.get("name") or ""), value))
        evidence = value if value else None
        signals.append({"code": f"name_match_{field}", "matched": matched, "points": weight if matched else 0, "evidence": evidence})
        if matched:
            name_matched = True
            points += weight
        else:
            reasons.append(f"{field}_name_match_missing")

    page_text = page.text or ""
    compact_text = _compact(page_text)
    corroboration = False
    for field, code, weight in (("ntn", "registry_identifier", 30), ("secp_id", "registry_identifier", 30)):
        identifier = str(company.get(field) or "").strip()
        compact_identifier = _compact(identifier)
        if len(compact_identifier) < 6:
            continue
        matched = compact_identifier in compact_text
        signals.append({"code": code, "matched": matched, "points": weight if matched else 0, "evidence": identifier if matched else None})
        if matched:
            points += weight
            corroboration = True
        else:
            reasons.append("registry_identifier_not_found_on_page")

    address = str(company.get("full_address") or "").strip()
    compact_address = _compact(address)
    address_match = bool(len(compact_address) >= 8 and compact_address in compact_text)
    signals.append({"code": "address_match", "matched": address_match, "points": 15 if address_match else 0, "evidence": address if address_match else None})
    if address_match:
        points += 15
        corroboration = True
    else:
        reasons.append("address_match_missing")

    source_phone = str(company.get("main_phone") or "").strip()
    company_phone = normalize_phone(source_phone)
    phone_variants = {_compact(source_phone), _compact(company_phone or "")}
    phone_variants.discard("")
    phone_match = any(len(value) >= 9 and value in compact_text for value in phone_variants)
    signals.append({"code": "phone_match", "matched": phone_match, "points": 15 if phone_match else 0, "evidence": company_phone if phone_match else None})
    if phone_match:
        points += 15
        corroboration = True
    else:
        reasons.append("phone_match_missing")

    final_url = page.final_url or page.url or candidate_url
    stable = extract_domain(final_url) == candidate_domain
    signals.append({"code": "redirect_host_stability", "matched": stable, "points": 5 if stable else 0, "evidence": final_url})
    if stable:
        points += 5
    else:
        reasons.append("redirect_host_changed")

    score = min(100, round(points / 120 * 100))
    domain_label = _compact(candidate_domain.split(".", 1)[0])
    company_tokens = [tok for tok in normalize_name(str(company.get("name") or "")).split() if len(tok) >= 4]
    domain_matches_brand = bool(domain_label and any(tok in domain_label for tok in company_tokens))
    wikidata_identity_corroborated = (
        str(company.get("primary_source") or "") == "LAYER_L_WIKIDATA"
        and stable
        and (
            sum(1 for s in signals if s["code"].startswith("name_match_") and s["matched"]) >= 2
            or (name_matched and domain_matches_brand)
        )
    )
    l0_enabled = is_feature_enabled("EXTRACT_L0_DOMAIN_FIX")
    if l0_enabled and page.outcome in _TRANSIENT_FETCH_OUTCOMES:
        return _candidate_result(
            status="UNVERIFIED_FETCH_FAILED",
            candidate_url=candidate_url,
            candidate_domain=candidate_domain,
            score=0,
            signals=signals,
            reasons=[f"transient_fetch_failed:{page.outcome}"],
        )

    if wikidata_identity_corroborated and not corroboration:
        corroboration = True
        score = max(score, 65)
        signals.append({"code": "wikidata_p856_first_party_identity", "matched": True, "points": 25, "evidence": final_url})
    if l0_enabled and not corroboration and name_matched:
        email_cand_url = extract_email_domain_candidate(company)
        email_cand_domain = extract_domain(email_cand_url) if email_cand_url else None
        if email_cand_domain and email_cand_domain == candidate_domain:
            corroboration = True
            score = max(score, 65)
            signals.append({"code": "observed_email_domain_match", "matched": True, "points": 25, "evidence": email_cand_domain})
    confirmed = score >= 65 and name_matched and corroboration and stable
    if not name_matched:
        reasons.append("company_name_not_attributed_on_candidate_page")
    if not corroboration:
        reasons.append("independent_registry_address_or_phone_cross_reference_missing")
    if score < 65:
        reasons.append("score_below_confirmation_threshold")
    ok_status = "VERIFIED" if l0_enabled else "PASS"
    return _candidate_result(
        status=ok_status if confirmed else "UNKNOWN",
        candidate_url=candidate_url,
        candidate_domain=candidate_domain,
        official_domain=candidate_domain if (l0_enabled and confirmed) else None,
        score=score,
        signals=signals,
        reasons=list(dict.fromkeys(reasons)),
    )


async def _evaluate_candidate(
    company: dict[str, Any],
    candidate_url: str,
    *,
    rate_limiter: Any,
    fetch: Any,
) -> dict[str, Any]:
    candidate_domain = extract_domain(candidate_url)
    hard_non_company = bool(
        candidate_domain
        and (
            _matches_host(candidate_domain, _NON_COMPANY_DOMAINS)
            or _matches_host(candidate_domain, FREE_EMAIL_DOMAINS)
            or is_disallowed_company_domain(candidate_url)
            or re.search(r"(^|\.)[^.]*jobs?\.[^.]+$", candidate_domain)
        )
    )
    policy, policy_reason = check_url(candidate_url)
    if hard_non_company or policy is not CrawlPolicy.ALLOWED_AUTOMATED:
        result = score_domain_candidate(company, candidate_url, ScrapedPage(url=candidate_url, outcome="NOT_FETCHED"))
        if not hard_non_company and policy is CrawlPolicy.BLOCKED:
            result["status"] = "UNKNOWN"
            result["reasons"] = [policy_reason or "candidate_not_allowed_by_crawl_policy"]
        return result

    page: ScrapedPage | None = None
    for attempt in range(2):
        await rate_limiter.acquire("website", 25)
        page = await fetch(candidate_url)
        if page.outcome not in _TRANSIENT_FETCH_OUTCOMES or attempt == 1:
            break
        retry_after = page.retry_after_sec or 0.25
        await asyncio.sleep(min(max(float(retry_after), 0.1), 2.0))
    assert page is not None
    return score_domain_candidate(company, candidate_url, page)


async def resolve_official_domain(
    company: dict[str, Any],
    *,
    org_id: str,
    cache: Any | None = None,
    rate_limiter: Any | None = None,
    fetch: Any | None = None,
) -> dict[str, Any]:
    """Evaluate explicit website or observed email domain; never guess from company name."""
    source = str(company.get("primary_source") or "")
    website_url = str(company.get("website") or "").strip()
    email_url = extract_email_domain_candidate(company)

    candidates: list[str] = []
    if source in SOURCE_PROVIDED_WEBSITE_SOURCES and website_url:
        candidates.append(website_url)
    if email_url:
        email_domain = extract_domain(email_url)
        if not any(extract_domain(c) == email_domain for c in candidates):
            candidates.append(email_url)

    if not candidates:
        if source not in SOURCE_PROVIDED_WEBSITE_SOURCES and not email_url:
            return {"status": "UNKNOWN", "candidate_scores": [], "reasons": ["source_not_allowed_for_domain_candidate"], "review_required": True}
        return {"status": "UNKNOWN", "candidate_scores": [], "reasons": ["no_source_provided_website_slug_guessing_prohibited"], "review_required": True}

    l0_enabled = is_feature_enabled("EXTRACT_L0_DOMAIN_FIX")
    cache_ns = "official_domain_resolution_v2" if l0_enabled else "official_domain_resolution"
    cache = cache or _DEFAULT_CACHE
    rate_limiter = rate_limiter or _DEFAULT_RATE_LIMITER
    identity = str(company.get("ntn") or company.get("secp_id") or company.get("normalized_name") or normalize_name(str(company.get("name") or "")))
    cache_key = f"{org_id}:{source}:{identity}:{'|'.join(c.casefold() for c in candidates)}"
    cached = cache.get(cache_ns, cache_key)
    if cached is not None:
        return cached

    if fetch is None:
        from tools.scraper import scrape_url

        fetch = scrape_url

    scored: list[dict[str, Any]] = []
    for cand_url in candidates:
        scored.append(await _evaluate_candidate(company, cand_url, rate_limiter=rate_limiter, fetch=fetch))

    verified = [c for c in scored if c.get("status") == "VERIFIED"]
    if verified:
        best = verified[0]
        # Keep non-verified candidates as UNKNOWN so spelling mismatches are explicit
        for c in scored:
            if c is not best and c.get("status") != "VERIFIED":
                c["status"] = "UNKNOWN"
        result = {
            "status": "VERIFIED",
            "official_domain": best.get("official_domain"),
            "candidate_url": best.get("candidate_url"),
            "candidate_scores": scored,
            "reasons": best.get("reasons", []),
            "review_required": True,
        }
    else:
        best = scored[0]
        result = {
            "status": best.get("status", "UNKNOWN"),
            "candidate_scores": scored,
            "reasons": best.get("reasons", []),
            "review_required": True,
        }
    if result.get("status") != "UNVERIFIED_FETCH_FAILED":
        cache.set(cache_ns, cache_key, result)
    return result
