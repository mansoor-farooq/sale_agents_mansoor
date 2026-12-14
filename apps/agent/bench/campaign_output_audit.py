"""Read-only, source-grounded audit of a campaign result.

The campaign remains the system of record for what was observed.  This module
only compares that output with caller-supplied fresh page evidence; it never
changes a lead, approves a domain, or calls a provider.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
import re
from typing import Any, Mapping
from urllib.parse import urlparse


CLAIM_STATUSES = {"SUPPORTED", "CONFLICT", "MISSING", "STALE", "UNVERIFIED"}


def _host(value: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    parsed = urlparse(raw if "://" in raw else "https://" + raw)
    return (parsed.hostname or "").casefold().removeprefix("www.").rstrip(".")


def _parse_date(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return (parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None
            else parsed.astimezone(timezone.utc))


def _page_text(page: Any) -> str:
    if isinstance(page, str):
        return page
    if isinstance(page, Mapping):
        text = page.get("text") or page.get("raw_html") or ""
        return str(text)
    return ""


def _contains(haystack: str, needle: Any) -> bool:
    return bool(str(needle or "").strip()) and str(needle).casefold() in haystack.casefold()


def _page_for(pages: Mapping[str, Any], url: str) -> Any:
    if url in pages:
        return pages[url]
    wanted = (urlparse(url).geturl().rstrip("/") or url).casefold()
    for candidate, page in pages.items():
        normalized = (urlparse(str(candidate)).geturl().rstrip("/") or str(candidate)).casefold()
        if normalized == wanted:
            return page
    return None


def _stale(claim: Mapping[str, Any], now: datetime) -> bool:
    if str(claim.get("status") or "").upper() == "STALE":
        return True
    valid_until = _parse_date(claim.get("valid_until"))
    return valid_until is not None and valid_until <= now


def _claim_result(claim: Mapping[str, Any], row: Mapping[str, Any], pages: Mapping[str, Any],
                  now: datetime) -> dict[str, Any]:
    field = str(claim.get("field") or "")
    value = str(claim.get("value") or "").strip()
    source_url = str(claim.get("source_url") or "").strip()
    excerpt = str(claim.get("excerpt") or claim.get("passage") or "").strip()
    reason = ""
    status = "UNVERIFIED"
    page = _page_for(pages, source_url) if source_url else None
    domain = str(row.get("resolved_domain") or row.get("source_url") or "")
    if not field or not value or not source_url or not excerpt:
        reason = "claim is missing field, value, source_url, or verbatim excerpt"
    elif _stale(claim, now):
        status, reason = "STALE", "campaign claim is marked stale or past valid_until"
    elif _host(source_url) != _host(domain):
        reason = "claim source host does not match the campaign company domain"
    elif page is None:
        status, reason = "MISSING", "fresh page evidence was not supplied for source_url"
    else:
        text = _page_text(page)
        if not _contains(text, excerpt) or not _contains(excerpt, value):
            reason = "fresh page does not contain the exact excerpt and value"
        else:
            status, reason = "SUPPORTED", "fresh page contains the exact attributed excerpt"
    return {
        "claim_id": claim.get("id"), "field": field, "value": value,
        "source_url": source_url, "status": status, "reason": reason,
    }


def _mark_conflicts(results: list[dict[str, Any]]) -> None:
    by_field: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for result in results:
        if result["status"] == "SUPPORTED":
            by_field[result["field"]].append(result)
    for field_results in by_field.values():
        values = {str(item["value"]).casefold() for item in field_results}
        if len(values) <= 1:
            continue
        for item in field_results:
            item["status"] = "CONFLICT"
            item["reason"] = "fresh evidence contains multiple distinct values for the same field"


def _contact_key(contact: Mapping[str, Any]) -> tuple[str, str]:
    field = str(contact.get("field") or contact.get("type") or "").strip().casefold()
    value = re.sub(r"\s+", "", str(contact.get("value") or "").strip().casefold())
    return field, value


def _contact_sources(contact: Mapping[str, Any]) -> list[tuple[str, str]]:
    urls = contact.get("source_urls") or [contact.get("source_url")]
    excerpts = contact.get("excerpts") or [contact.get("excerpt")]
    urls = urls if isinstance(urls, list) else [urls]
    excerpts = excerpts if isinstance(excerpts, list) else [excerpts]
    pairs: list[tuple[str, str]] = []
    for item in excerpts:
        if isinstance(item, Mapping):
            pairs.append((str(item.get("source_url") or ""), str(item.get("excerpt") or "")))
    if not pairs:
        pairs = [(str(url or ""), str(excerpt or ""))
                 for url, excerpt in zip(urls, excerpts)]
    if not pairs:
        pairs = [(str(url or ""), "") for url in urls]
    return pairs


def _audit_contacts(row: Mapping[str, Any], pages: Mapping[str, Any]) -> tuple[list[dict[str, Any]], int]:
    unique: dict[tuple[str, str], dict[str, Any]] = {}
    unsourced = 0
    domain = str(row.get("resolved_domain") or row.get("source_url") or "")
    for contact in row.get("contacts") or []:
        if not isinstance(contact, Mapping):
            unsourced += 1
            continue
        key = _contact_key(contact)
        if not key[0] or not key[1]:
            unsourced += 1
            continue
        result = unique.setdefault(key, {
            "field": contact.get("field") or contact.get("type"),
            "value": contact.get("value"), "source_urls": [], "excerpts": [],
            "status": "UNVERIFIED",
            "reasons": [],
        })
        excerpts_value = contact.get("excerpts") or []
        excerpt_items = excerpts_value if isinstance(excerpts_value, list) else [excerpts_value]
        observed = contact.get("observed_at") or any(
            isinstance(item, Mapping) and item.get("observed_at") for item in excerpt_items
        )
        if not observed:
            result["reasons"].append("contact is missing observed_at")
        supported = False
        for source_url, excerpt in _contact_sources(contact):
            if source_url and source_url not in result["source_urls"]:
                result["source_urls"].append(source_url)
            if excerpt and excerpt not in result["excerpts"]:
                result["excerpts"].append(excerpt)
            if _host(source_url) != _host(domain):
                result["reasons"].append("contact source host does not match company domain")
                continue
            page = _page_for(pages, source_url)
            if page is None:
                result["reasons"].append("fresh page evidence was not supplied")
                continue
            text = _page_text(page)
            if observed and _contains(text, excerpt) and _contains(excerpt, contact.get("value")):
                supported = True
            else:
                result["reasons"].append("contact excerpt/value is not a verbatim page substring")
        if supported:
            result["status"] = "SUPPORTED"
        else:
            unsourced += 1
            result["reasons"].append("no source-backed contact observation")
    return list(unique.values()), unsourced


def audit_campaign_result(result: Mapping[str, Any], pages: Mapping[str, Any], *,
                          now: datetime | None = None) -> dict[str, Any]:
    """Audit campaign rows against caller-supplied fresh page evidence.

    ``pages`` is intentionally an injected map so production callers can apply
    their existing robots/crawl policy and tests can remain fully offline.
    """
    now = now or datetime.now(timezone.utc)
    rows = result.get("companies") if isinstance(result, Mapping) else []
    rows = rows if isinstance(rows, list) else []
    audited: list[dict[str, Any]] = []
    counts = {status: 0 for status in CLAIM_STATUSES}
    contact_total = contact_supported = unsourced_contacts = 0
    for row in rows:
        if not isinstance(row, Mapping):
            continue
        claims = row.get("claims") or []
        claim_results = [_claim_result(claim, row, pages, now)
                         for claim in claims if isinstance(claim, Mapping)]
        _mark_conflicts(claim_results)
        for item in claim_results:
            counts[item["status"]] += 1
        contacts, unsourced = _audit_contacts(row, pages)
        contact_total += len(contacts)
        contact_supported += sum(item["status"] == "SUPPORTED" for item in contacts)
        unsourced_contacts += unsourced
        audited.append({
            "company_name": row.get("company_name"),
            "resolved_domain": row.get("resolved_domain"),
            "domain_status": row.get("domain_status"),
            "claim_results": claim_results,
            "contacts": contacts,
            "unsourced_contact_count": unsourced,
        })
    return {
        "companies": audited,
        "summary": {
            "company_count": len(audited),
            "claim_counts": counts,
            "contact_count": contact_total,
            "source_backed_contact_count": contact_supported,
            "unsourced_contact_count": unsourced_contacts,
            "paid_provider_calls": int((result.get("run_metrics") or {}).get("paid_provider_calls") or 0),
            "gemini_calls": int((result.get("run_metrics") or {}).get("gemini_calls") or 0),
        },
    }

