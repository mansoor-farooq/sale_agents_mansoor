from __future__ import annotations

from typing import Any
from urllib.parse import urlparse


# These are common directory, listicle, and research sites that produce pages
# about companies rather than a company-owned sales prospect.
NON_COMPANY_DOMAINS = frozenset(
    {
        "businesslist.pk",
        "ensun.io",
        "graana.com",
        "icontainers.com",
        "pakbusinessworld.com",
        "pdfcoffee.com",
        "tdap.gov.pk",
        "tracedataresearch.com",
        "tracxn.com",
        "fbati.com",
        "thelandofpurepeople.com",
        "hazirco.com",
    }
)

NON_COMPANY_PATH_MARKERS = (
    "/career",
    "/directory",
    "/jobs",
    "/job/",
    "/list/",
    "/lists/",
    "/market-report",
    "/market-research",
    "/search/",
)

LISTICLE_TITLE_MARKERS = (
    "list of ",
    "top ",
    "directory",
    "market report",
    "market trends",
    "comprehensive overview",
    "startups in ",
    "companies in ",
    "members list",
)

SELLER_TITLE_MARKERS = (
    "software house",
    "software company",
    "software development company",
    "web development agency",
    "web design agency",
    "mobile app development",
    "digital marketing agency",
    "seo agency",
    "it consulting",
    "it services company",
    "staff augmentation",
    "offshore development",
)


def _domain(value: str | None) -> str:
    raw = (value or "").strip().lower()
    if not raw:
        return ""
    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    return (parsed.hostname or "").removeprefix("www.")


def job_signals_enabled(config: dict[str, Any] | None) -> bool:
    """Job/hiring signals are opt-in; sales-only campaigns never enable them by default."""
    cfg = config or {}
    if cfg.get("salesOnly") or cfg.get("sales_only"):
        return False
    return bool(cfg.get("includeJobSignals") or cfg.get("include_job_signals"))


def verified_only_enabled(config: dict[str, Any] | None) -> bool:
    """Sales campaigns default to a source-quality gate; callers may opt out only for tests."""
    cfg = config or {}
    return bool(cfg.get("verifiedOnly", cfg.get("verified_only", True)))


def is_sales_company_candidate(
    candidate: dict[str, Any],
    *,
    sales_only: bool = True,
) -> tuple[bool, str | None]:
    """Reject search pages that describe companies instead of being company prospects.

    Imported, registry, and chamber records are left intact. The stricter checks
    only apply to web-search candidates, where listicles and directories are the
    most common source of false-positive leads.
    """
    if not sales_only or candidate.get("primary_source") not in ("LAYER_E_SEARCH", "LAYER_J_OSM"):
        return True, None

    title = str(candidate.get("name") or "").strip().lower()
    description = str(candidate.get("description") or "").strip().lower()
    source_url = str(candidate.get("source_url") or candidate.get("website") or "").strip()
    parsed = urlparse(source_url if "://" in source_url else f"https://{source_url}")
    domain = _domain(str(candidate.get("domain") or parsed.hostname or ""))
    path = (parsed.path or "").lower()

    if candidate.get("primary_source") == "LAYER_E_SEARCH":
        if not domain:
            return False, "missing_company_domain"
        if domain in NON_COMPANY_DOMAINS or any(domain.endswith(f".{blocked}") for blocked in NON_COMPANY_DOMAINS):
            return False, "directory_or_research_domain"
        if path.endswith(".pdf") or any(marker in path for marker in NON_COMPANY_PATH_MARKERS):
            return False, "directory_or_document_path"
        if any(marker in title for marker in LISTICLE_TITLE_MARKERS):
            return False, "listicle_or_directory_title"

    if any(marker in title or marker in description for marker in SELLER_TITLE_MARKERS):
        return False, "competing_seller_or_agency"

    return True, None


def is_verified_sales_company_candidate(candidate: dict[str, Any]) -> tuple[bool, str | None]:
    """Apply the non-negotiable production gate for sales prospect records.

    This is intentionally stricter than the listicle filter: a record needs a
    canonical source URL/domain, a known source reliability score, and may not
    originate from the job-signal layer. Uncertain records stay reviewable but
    never enter a verified-only campaign result.
    """
    accepted, reason = is_sales_company_candidate(candidate, sales_only=True)
    if not accepted:
        return False, reason
    source = str(candidate.get("source_url") or candidate.get("website") or "").strip()
    domain = _domain(str(candidate.get("domain") or source))
    primary_source = str(candidate.get("primary_source") or "")
    reliability = float(candidate.get("source_reliability") or 0.0)
    if primary_source == "LAYER_H_JOBS" or "JOB_POSTING" in primary_source:
        return False, "job_signal_source_not_allowed"
    if not source or not domain:
        return False, "missing_canonical_company_source"
    if reliability < 0.80:
        return False, "source_reliability_below_verified_threshold"
    return True, None
