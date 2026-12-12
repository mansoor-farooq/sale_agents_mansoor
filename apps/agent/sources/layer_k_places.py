from __future__ import annotations

from typing import Any

import httpx

from config import settings
from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.identity_matcher import extract_domain, normalize_name, normalize_phone
from tools.lead_quality import is_sales_company_candidate
from tools.run_context import ProviderStatus, current_org_id, record_call, status_from_exception
from tools.provider_policy import guard

PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
_FIELD_MASK = (
    "places.id,places.displayName,places.formattedAddress,"
    "places.websiteUri,places.nationalPhoneNumber,places.internationalPhoneNumber,places.types"
)


class GooglePlacesSource(BaseSource):
    """Layer K: Google Places API (New) local business discovery."""

    code = "LAYER_K_PLACES"
    name = "Google Places Local Business Discovery"
    layer = 5
    reliability = 0.88

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        if not guard("google_places", "discovery"):
            return []
        api_key = settings.GOOGLE_PLACES_API_KEY.strip()
        if not api_key:
            record_call("google_places", "discovery", ProviderStatus.NOT_CONFIGURED)
            return []

        country = str(query_params.get("country") or "Pakistan").strip()
        cities = list(query_params.get("cities") or [])
        if not cities and query_params.get("city"):
            cities = [str(query_params["city"]).strip()]
        if not cities:
            cities = ["Karachi"] if country.lower() == "pakistan" else [country]

        industry = str(query_params.get("industry") or "business").strip()
        limit = int(query_params.get("limit") or 20)
        sales_only = bool(query_params.get("sales_only", True))
        rejected = query_params.setdefault("_rejected_candidates", [])

        discovered: list[RawCompany] = []
        seen: set[str] = set()

        for city in cities:
            if len(discovered) >= limit:
                break
            text_query = f"{industry} in {city}, {country}".strip(", ")
            cache_key = f"{current_org_id()}:{text_query.lower()}:{limit}"
            places = self.cache.get("places_discovery", cache_key)
            if places is None:
                await self.rate_limiter.acquire("google_places", 20)
                try:
                    async with httpx.AsyncClient(timeout=20.0) as client:
                        if not guard("google_places", "discovery"):
                            return []
                        resp = await client.post(
                            PLACES_TEXT_SEARCH_URL,
                            headers={
                                "X-Goog-Api-Key": api_key,
                                "X-Goog-FieldMask": _FIELD_MASK,
                                "Content-Type": "application/json",
                            },
                            json={"textQuery": text_query, "maxResultCount": min(20, limit)},
                        )
                        resp.raise_for_status()
                        places = (resp.json() or {}).get("places") or []
                except Exception as exc:
                    record_call("google_places", "discovery", status_from_exception(exc))
                    raise
                self.cache.set("places_discovery", cache_key, places, ttl_seconds=86400 * 3)
                record_call("google_places", "discovery", ProviderStatus.OK if places else ProviderStatus.EMPTY)

            for place in places:
                if len(discovered) >= limit:
                    break
                place_id = str(place.get("id") or "").strip()
                name = str((place.get("displayName") or {}).get("text") or "").strip()
                if not name or not place_id:
                    continue
                source_url = f"https://www.google.com/maps/place/?q=place_id:{place_id}"
                website = str(place.get("websiteUri") or "").strip() or None
                phone = normalize_phone(
                    str(place.get("internationalPhoneNumber") or place.get("nationalPhoneNumber") or "")
                )
                domain = extract_domain(website)
                dedupe_key = domain or f"{normalize_name(name)}:{city.lower()}"
                if dedupe_key in seen:
                    continue

                types = [str(t) for t in (place.get("types") or []) if t]
                candidate_dict = {
                    "name": name,
                    "website": website,
                    "domain": domain,
                    "source_url": source_url,
                    "primary_source": self.code,
                    "description": " ".join(types),
                }
                accepted, reason = is_sales_company_candidate(candidate_dict, sales_only=sales_only)
                if not accepted:
                    rejected.append({"name": name, "source_url": source_url, "reason": reason or "rejected"})
                    continue

                seen.add(dedupe_key)
                discovered.append(
                    RawCompany(
                        name=name,
                        normalized_name=normalize_name(name),
                        domain=domain,
                        website=website,
                        industry=industry or (types[0] if types else None),
                        city=city,
                        country=country,
                        main_phone=phone,
                        full_address=str(place.get("formattedAddress") or "").strip() or None,
                        primary_source=self.code,
                        source_url=source_url,
                        source_urls=[source_url],
                        source_reliability=self.reliability,
                        raw_data={"google_place_id": place_id, "google_place_types": types},
                    )
                )

        return discovered[:limit]

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        return company, []
