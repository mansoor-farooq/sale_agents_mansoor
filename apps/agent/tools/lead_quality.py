from __future__ import annotations

import structlog
from typing import Any
from urllib.parse import urlparse

logger = structlog.get_logger(__name__)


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

_FMCG_INDUSTRY_MARKERS = (
    "fmcg",
    "food",
    "beverage",
    "tea",
    "spice",
    "biscuit",
    "confectionery",
    "consumer goods",
)


def _is_fmcg_target(candidate: dict[str, Any]) -> bool:
    raw_data = candidate.get("raw_data")
    raw_data = raw_data if isinstance(raw_data, dict) else {}
    target = raw_data.get("target_criteria")
    target = target if isinstance(target, dict) else {}
    values = (
        candidate.get("industry"),
        target.get("industry"),
        target.get("industries"),
    )
    flattened = " ".join(
        str(item).lower()
        for value in values
        for item in (value if isinstance(value, (list, tuple, set)) else [value])
        if item
    )
    return any(marker in flattened for marker in _FMCG_INDUSTRY_MARKERS)


def _osm_has_observed_fmcg_b2b_tag(candidate: dict[str, Any]) -> bool:
    """Require a first-party OSM industrial/wholesale tag for FMCG verification.

    A craft bakery, retail shop, or restaurant is not promoted to a B2B FMCG
    company merely because the campaign searched for FMCG. The accepted values
    are the exact OSM tags observed on the record.
    """
    raw_data = candidate.get("raw_data")
    raw_data = raw_data if isinstance(raw_data, dict) else {}
    tags = raw_data.get("osm_tags")
    if not isinstance(tags, dict):
        return False
    industrial = str(tags.get("industrial") or "").strip().lower()
    office = str(tags.get("office") or "").strip().lower()
    shop = str(tags.get("shop") or "").strip().lower()
    man_made = str(tags.get("man_made") or "").strip().lower()
    return (
        any(term in industrial for term in ("food", "beverage", "manufact", "processing", "factory", "tea", "spice", "biscuit", "confectionery"))
        or any(term in office for term in ("wholesale", "distributor", "distribution"))
        or shop == "wholesale"
        or man_made == "works"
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
    """Sales campaigns default to a source-quality gate.

    Callers may opt out via ``skip_verified_gate: True`` (explicit) or the
    legacy ``skip_db_persist: True`` test/smoke shortcut.  Production dispatches
    never set either flag, so the gate is always active in production.
    """
    cfg = config or {}
    if cfg.get("skip_verified_gate") or cfg.get("skip_db_persist"):
        return False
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
    if not sales_only or candidate.get("primary_source") not in ("LAYER_E_SEARCH", "LAYER_J_OSM", "LAYER_K_PLACES"):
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
    primary_source = str(candidate.get("primary_source") or "")
    reliability = float(candidate.get("source_reliability") or 0.0)
    if primary_source == "LAYER_H_JOBS" or "JOB_POSTING" in primary_source:
        return False, "job_signal_source_not_allowed"

    # An OSM node is provenance, not the company's official domain. Keep a
    # source-backed B2B row reviewable even when OSM has no website tag, but only
    # for an observed industrial/wholesale FMCG tag.
    if primary_source == "LAYER_J_OSM":
        if not str(candidate.get("source_url") or "").strip():
            return False, "missing_source_provenance"
        if _is_fmcg_target(candidate) and not _osm_has_observed_fmcg_b2b_tag(candidate):
            return False, "osm_record_is_not_observed_fmcg_b2b"
        if reliability < 0.80:
            return False, "source_reliability_below_verified_threshold"
        return True, None

    # Wikidata is eligible for downstream domain review only when its explicit
    # P856 website is valid. The Wikidata entity URL itself is never treated as
    # the company's official domain.
    if primary_source == "LAYER_L_WIKIDATA":
        website = str(candidate.get("website") or "").strip()
        domain = _domain(str(candidate.get("domain") or website))
        if not website or not domain:
            return False, "missing_explicit_wikidata_website"
        if domain in NON_COMPANY_DOMAINS or any(domain.endswith(f".{blocked}") for blocked in NON_COMPANY_DOMAINS):
            return False, "wikidata_website_is_non_company_domain"
        if reliability < 0.70:
            return False, "source_reliability_below_verified_threshold"
        return True, None

    source = str(candidate.get("source_url") or candidate.get("website") or "").strip()
    domain = _domain(str(candidate.get("domain") or source))
    if not source or not domain:
        return False, "missing_canonical_company_source"
    if reliability < 0.80:
        return False, "source_reliability_below_verified_threshold"
    return True, None


async def ai_pre_verify_buyer(
    candidate: dict[str, Any],
    *,
    llm: Any = None,
    sales_only: bool = True,
) -> tuple[bool, str | None]:
    """Token-saving pre-crawl check: rules first, then optional lightweight LLM buyer-vs-seller check."""
    accepted, reason = is_sales_company_candidate(candidate, sales_only=sales_only)
    if not accepted:
        return False, reason
    if not sales_only or llm is None:
        return True, None
    if hasattr(llm, "is_configured") and not llm.is_configured:
        return True, None

    name = str(candidate.get("name") or "").strip()
    domain = str(candidate.get("domain") or "").strip()
    desc = str(candidate.get("description") or "").strip()[:300]
    prompt = (
        f"Classify this business as BUYER or SELLER (software house, web/IT agency, directory, job board).\n"
        f"Name: {name}\nDomain: {domain}\nSnippet: {desc}\n"
        f"Reply with exactly one word: BUYER or SELLER."
    )
    try:
        reply = await llm.generate(prompt, system="You are a strict B2B lead classifier. Reply only BUYER or SELLER.", max_tokens=16)
    except Exception as exc:
        logger.warning("ai_pre_verify_llm_failed", error=str(exc))
        return True, "ai_pre_verify_skipped_llm_error"
    if reply and "SELLER" in str(reply).upper() and "BUYER" not in str(reply).upper():
        return False, "ai_pre_verify_rejected_seller"
    return True, None
