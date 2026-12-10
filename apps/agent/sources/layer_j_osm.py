from __future__ import annotations

from typing import Any

import httpx

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.identity_matcher import extract_domain, normalize_name, normalize_phone
from tools.lead_quality import is_sales_company_candidate
from tools.run_context import ProviderStatus, current_org_id, record_call

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
OVERPASS_API_URL = "https://overpass-api.de/api/interpreter"
_USER_AGENT = "sale-agents-osm-discovery/1.0"

_INDUSTRY_OSM_FILTERS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("clinic", ('["amenity"~"clinic|hospital|doctors|dentist|pharmacy"]', '["healthcare"]')),
    ("medical", ('["amenity"~"clinic|hospital|doctors|dentist|pharmacy"]', '["healthcare"]')),
    ("pharma", ('["amenity"~"pharmacy|clinic"]', '["shop"="chemist"]', '["industrial"~"pharmaceutical"]')),
    ("restaurant", ('["amenity"~"restaurant|cafe|fast_food"]',)),
    ("food", ('["amenity"~"restaurant|cafe"]', '["shop"~"supermarket|bakery|convenience"]')),
    ("retail", ('["shop"]',)),
    ("ecommerce", ('["shop"]',)),
    ("logistics", ('["office"="logistics"]', '["industrial"~"warehouse|logistics"]')),
    ("warehouse", ('["industrial"~"warehouse|logistics"]', '["building"="warehouse"]')),
    ("manufacturing", ('["industrial"]', '["craft"]', '["man_made"="works"]')),
    ("textile", ('["industrial"]', '["craft"]', '["shop"~"clothes|fabric"]')),
)
_DEFAULT_OSM_FILTERS = ('["shop"]', '["office"]', '["amenity"~"clinic|hospital|restaurant|bank"]', '["industrial"]')


def _osm_filters_for_industry(industry: str | None) -> tuple[str, ...]:
    lowered = (industry or "").strip().lower()
    if not lowered:
        return _DEFAULT_OSM_FILTERS
    for key, filters in _INDUSTRY_OSM_FILTERS:
        if key in lowered:
            return filters
    return _DEFAULT_OSM_FILTERS


def _build_overpass_query(bbox: tuple[float, float, float, float], filters: tuple[str, ...], limit: int) -> str:
    south, west, north, east = bbox
    clauses = []
    for f in filters:
        clauses.append(f'  node{f}["name"]({south},{west},{north},{east});')
        clauses.append(f'  way{f}["name"]({south},{west},{north},{east});')
    body = "\n".join(clauses)
    return f"[out:json][timeout:25];\n(\n{body}\n);\nout center {max(10, min(limit * 3, 200))};"


class OSMOverpassSource(BaseSource):
    """Layer J: Free OpenStreetMap (Nominatim + Overpass) local business discovery."""

    code = "LAYER_J_OSM"
    name = "OpenStreetMap Local Business Discovery"
    layer = 5
    reliability = 0.84

    async def _geocode_bbox(self, city: str, country: str) -> tuple[float, float, float, float] | None:
        cache_key = f"bbox:{city.lower()}:{country.lower()}"
        cached = self.cache.get("osm_discovery", cache_key)
        if cached and len(cached) == 4:
            return tuple(float(x) for x in cached)  # type: ignore[return-value]

        await self.rate_limiter.acquire("nominatim", 30)
        q = f"{city}, {country}".strip(", ")
        async with httpx.AsyncClient(timeout=15.0, headers={"User-Agent": _USER_AGENT}) as client:
            resp = await client.get(NOMINATIM_SEARCH_URL, params={"q": q, "format": "json", "limit": 1})
            resp.raise_for_status()
            rows = resp.json() or []
        if not rows or not rows[0].get("boundingbox"):
            return None
        # Nominatim returns [south, north, west, east]
        s, n, w, e = [float(v) for v in rows[0]["boundingbox"]]
        bbox = (s, w, n, e)
        self.cache.set("osm_discovery", cache_key, list(bbox), ttl_seconds=86400 * 7)
        return bbox

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        country = str(query_params.get("country") or "Pakistan").strip()
        cities = list(query_params.get("cities") or [])
        if not cities and query_params.get("city"):
            cities = [str(query_params["city"]).strip()]
        if not cities:
            cities = ["Karachi"] if country.lower() == "pakistan" else [country]

        industry = str(query_params.get("industry") or "").strip() or None
        limit = int(query_params.get("limit") or 20)
        sales_only = bool(query_params.get("sales_only", True))
        filters = _osm_filters_for_industry(industry)
        rejected = query_params.setdefault("_rejected_candidates", [])

        discovered: list[RawCompany] = []
        seen: set[str] = set()

        for city in cities:
            if len(discovered) >= limit:
                break
            cache_key = f"{current_org_id()}:{city.lower()}:{country.lower()}:{(industry or '').lower()}:{limit}"
            elements = self.cache.get("osm_discovery", cache_key)
            if elements is None:
                bbox = await self._geocode_bbox(city, country)
                if not bbox:
                    record_call("osm", "discovery", ProviderStatus.EMPTY)
                    continue
                await self.rate_limiter.acquire("overpass", 20)
                ov_query = _build_overpass_query(bbox, filters, limit)
                async with httpx.AsyncClient(timeout=30.0, headers={"User-Agent": _USER_AGENT}) as client:
                    resp = await client.post(OVERPASS_API_URL, data={"data": ov_query})
                    resp.raise_for_status()
                    elements = (resp.json() or {}).get("elements") or []
                self.cache.set("osm_discovery", cache_key, elements, ttl_seconds=86400 * 3)
                record_call("osm", "discovery", ProviderStatus.OK if elements else ProviderStatus.EMPTY)

            for el in elements:
                if len(discovered) >= limit:
                    break
                tags = el.get("tags") or {}
                name = str(tags.get("name") or "").strip()
                if not name:
                    continue
                el_type = str(el.get("type") or "node")
                el_id = el.get("id")
                source_url = f"https://www.openstreetmap.org/{el_type}/{el_id}" if el_id else ""
                if not source_url:
                    continue

                website = str(tags.get("website") or tags.get("contact:website") or tags.get("url") or "").strip() or None
                phone = normalize_phone(str(tags.get("phone") or tags.get("contact:phone") or ""))
                email = str(tags.get("email") or tags.get("contact:email") or "").strip() or None
                domain = extract_domain(website or email)
                dedupe_key = domain or f"{normalize_name(name)}:{city.lower()}"
                if dedupe_key in seen:
                    continue

                candidate_dict = {
                    "name": name,
                    "website": website,
                    "domain": domain,
                    "source_url": source_url,
                    "primary_source": self.code,
                    "description": " ".join(str(v) for v in tags.values() if isinstance(v, str)),
                }
                accepted, reason = is_sales_company_candidate(candidate_dict, sales_only=sales_only)
                if not accepted:
                    rejected.append({"name": name, "source_url": source_url, "reason": reason or "rejected"})
                    continue

                seen.add(dedupe_key)
                area = str(tags.get("addr:suburb") or tags.get("addr:neighbourhood") or "").strip() or None
                discovered.append(
                    RawCompany(
                        name=name,
                        normalized_name=normalize_name(name),
                        domain=domain,
                        website=website,
                        industry=industry or tags.get("shop") or tags.get("amenity") or tags.get("industrial"),
                        city=str(tags.get("addr:city") or city).strip(),
                        area=area,
                        country=country,
                        main_phone=phone,
                        main_email=email,
                        primary_source=self.code,
                        source_url=source_url,
                        source_urls=[source_url],
                        source_reliability=self.reliability,
                        raw_data={"osm_tags": tags, "osm_id": el_id, "osm_type": el_type},
                    )
                )

        return discovered[:limit]

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        return company, []
