"""Deterministic cross-layer merge for discovery candidates.

Layers run strictly one after another in a fixed priority order. When two
layers return the same company, the earlier layer's record wins; the later
one only fills fields the winner left empty and adds its source URLs.
Nothing is ever invented: an empty field stays empty.
"""

from __future__ import annotations

from typing import Any

from models.company import RawCompany
from tools.identity_matcher import normalize_name

_FILLABLE = (
    "domain", "website", "industry", "sub_industry", "business_type", "city", "area", "province",
    "full_address", "main_phone", "main_email", "whatsapp_number", "linkedin_url",
    "facebook_url", "instagram_url", "tiktok_url", "ntn", "secp_id",
)


def company_key(company: RawCompany) -> str:
    if company.domain:
        return f"d:{company.domain.casefold()}"
    name = company.normalized_name or normalize_name(company.name)
    return f"n:{name}:{(company.city or '').casefold()}"


def merge_layers(companies: list[RawCompany]) -> tuple[list[RawCompany], int]:
    """Return (merged list in first-seen order, number of duplicates folded)."""
    by_key: dict[str, RawCompany] = {}
    order: list[str] = []
    folded = 0
    for company in companies:
        key = company_key(company)
        winner = by_key.get(key)
        if winner is None:
            by_key[key] = company
            order.append(key)
            continue
        folded += 1
        for field in _FILLABLE:
            if not getattr(winner, field) and getattr(company, field):
                setattr(winner, field, getattr(company, field))
        for url in [company.source_url, *company.source_urls]:
            if url and url not in winner.source_urls:
                winner.source_urls.append(url)
        also = winner.raw_data.setdefault("also_found_by", [])
        if company.primary_source not in also and company.primary_source != winner.primary_source:
            also.append(company.primary_source)
    return [by_key[k] for k in order], folded
