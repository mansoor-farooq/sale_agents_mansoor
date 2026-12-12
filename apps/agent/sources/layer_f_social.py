from __future__ import annotations

import re
from typing import Any

from models.company import EnrichedCompany, FacebookBusinessData, InstagramBusinessData, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from sources.layer_e_search import SearchEngineSource
from tools.query_builder import QueryBuilder
from tools.run_context import current_org_id

PERSONAL_PROFILE_MARKERS = (
    "/profile.php",
    "/people/",
    "/friends",
    "facebook.com/me",
)


def is_public_business_page(url: str) -> bool:
    """Enforce Rule 4: accept ONLY public business pages; reject personal profile URLs."""
    lower = (url or "").strip().lower()
    if not lower:
        return False
    if any(marker in lower for marker in PERSONAL_PROFILE_MARKERS):
        return False
    return "facebook.com/" in lower or "instagram.com/" in lower or "tiktok.com/" in lower


def analyze_ordering_method(text: str) -> str:
    """Detect manual vs online ordering workflows from public business page copy."""
    lower = (text or "").lower()
    if any(k in lower for k in ["dm to order", "inbox for price", "inbox to order", "whatsapp to order", "wa.me/"]):
        return "MANUAL_DM_WHATSAPP"
    if any(k in lower for k in ["cash on delivery", "cod available", "call for order", "order via call"]):
        return "MANUAL_PHONE_COD"
    if any(k in lower for k in ["shop now", "add to cart", "website", "order online"]):
        return "WEBSITE_ECOMMERCE"
    return "UNKNOWN"


class SocialBusinessSource(BaseSource):
    """Layer F (Layer 6): Public Facebook/Instagram business page discovery (Rule 4 compliant)."""

    code = "LAYER_F_SOCIAL"
    name = "Public Social Business Pages (Facebook / Instagram)"
    layer = 6
    reliability = 0.78

    def __init__(self, search_source: SearchEngineSource | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.search_source = search_source or SearchEngineSource(
            cache=self.cache,
            rate_limiter=self.rate_limiter,
        )
        self.query_builder = QueryBuilder()

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        return []

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        signals: list[BusinessSignal] = []
        cache_key = f"{current_org_id()}:{company.domain or company.normalized_name}".lower()
        cached = self.cache.get("social_analysis", cache_key)
        if cached:
            if cached.get("facebook_data"):
                company.facebook_data = FacebookBusinessData(**cached["facebook_data"])
                company.has_facebook_business = True
            if cached.get("instagram_data"):
                company.instagram_data = InstagramBusinessData(**cached["instagram_data"])
                company.has_instagram_business = True
            return company, [BusinessSignal(**s) for s in cached.get("signals", [])]

        fb_url = company.facebook_url if is_public_business_page(company.facebook_url or "") else None
        ig_url = company.instagram_url if is_public_business_page(company.instagram_url or "") else None

        if not fb_url and not ig_url:
            country = getattr(company, "country", None) or "Pakistan"
            for q in self.query_builder.social_business_queries(company.name, company.city, country):
                hits = await self.search_source.search(q, num=3, country_code=country)
                for hit in hits:
                    link = hit.get("link", "")
                    if not is_public_business_page(link):
                        continue
                    snippet = hit.get("snippet", "")
                    if "facebook.com" in link.lower() and not fb_url:
                        fb_url = link
                        ordering = analyze_ordering_method(snippet)
                        company.facebook_url = fb_url
                        company.has_facebook_business = True
                        company.facebook_data = FacebookBusinessData(
                            page_url=fb_url,
                            page_name=hit.get("title"),
                            about=snippet,
                            ordering_method=ordering,
                            source_url=fb_url,
                        )
                        if ordering in ("MANUAL_DM_WHATSAPP", "MANUAL_PHONE_COD"):
                            signals.append(
                                BusinessSignal(
                                    signal=f"Public business page relies on manual ordering ({ordering})",
                                    signal_type="SOCIAL_ORDERING",
                                    service="ECOMMERCE",
                                    source_url=fb_url,
                                    source_type=self.code,
                                    source_layer=self.layer,
                                    source_reliability=self.reliability,
                                    raw_text=snippet[:300],
                                )
                            )
                    elif "instagram.com" in link.lower() and not ig_url:
                        ig_url = link
                        ordering = analyze_ordering_method(snippet)
                        company.instagram_url = ig_url
                        company.has_instagram_business = True
                        company.instagram_data = InstagramBusinessData(
                            profile_url=ig_url,
                            handle=re.sub(r".*instagram\.com/", "", ig_url).strip("/"),
                            bio=snippet,
                            ordering_method=ordering,
                            source_url=ig_url,
                        )
                    elif "tiktok.com" in link.lower() and not company.tiktok_url:
                        company.tiktok_url = link
                        company.has_tiktok_business = True
                        ordering = analyze_ordering_method(snippet)
                        if ordering in ("MANUAL_DM_WHATSAPP", "MANUAL_PHONE_COD"):
                            signals.append(
                                BusinessSignal(
                                    signal=f"Public TikTok business profile relies on manual ordering ({ordering})",
                                    signal_type="SOCIAL_ORDERING",
                                    service="ECOMMERCE",
                                    source_url=link,
                                    source_type=self.code,
                                    source_layer=self.layer,
                                    source_reliability=self.reliability,
                                    raw_text=snippet[:300],
                                )
                            )
        elif fb_url and company.facebook_data is None:
            company.has_facebook_business = True
            company.facebook_data = FacebookBusinessData(
                page_url=fb_url,
                page_name=company.name,
                ordering_method="UNKNOWN",
                source_url=fb_url,
            )

        if ig_url and company.instagram_data is None:
            company.has_instagram_business = True
            company.instagram_data = InstagramBusinessData(
                profile_url=ig_url,
                source_url=ig_url,
            )

        self.cache.set(
            "social_analysis",
            cache_key,
            {
                "facebook_data": company.facebook_data.model_dump(mode="json") if company.facebook_data else None,
                "instagram_data": company.instagram_data.model_dump(mode="json") if company.instagram_data else None,
                "signals": [s.model_dump(mode="json") for s in signals],
            },
        )
        return company, signals
