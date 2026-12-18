from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import re
import time

import httpx

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource, append_run_provenance, attach_provenance, build_provenance_record
from tools.identity_matcher import extract_domain, normalize_name, normalize_phone
from tools.lead_quality import is_sales_company_candidate, is_verified_sales_company_candidate
from tools.run_context import ProviderStatus, current_org_id, record_call

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
OVERPASS_API_URL = "https://overpass-api.de/api/interpreter"
# OSM Wiki-listed free Asia coverage (Pakistan is inside its extract).
OVERPASS_ASIA_URL = "https://ovp.dresel.systems/api-as/interpreter"
# Public Overpass mirrors go down independently (502, timeouts, "osm3s_osm_base"
# DB errors that arrive as HTTP 200 HTML). Every campaign gets the whole list;
# endpoints that failed recently are tried last, never dropped entirely.
OVERPASS_API_URLS = (
    OVERPASS_API_URL,
    OVERPASS_ASIA_URL,
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
)
OVERPASS_EXTENDED_API_URLS = OVERPASS_API_URLS
_ENDPOINT_COOLDOWN_SECONDS = 300.0
_OVERPASS_TIMEOUT = httpx.Timeout(30.0, connect=8.0)
_USER_AGENT = "sale-agents-osm-discovery/1.1 (+https://infotech.com.pk)"
_OSM_LICENSE_NOTE = "© OpenStreetMap contributors; database available under ODbL 1.0 with attribution and share-alike terms."
_OSM_PARSER_VERSION = "osm-overpass-v2"

_FMCG_BUYER_OSM_FILTERS = (
    '["industrial"~"food|beverage|manufactur|processing|factory|tea|spice|biscuit|confectionery"]',
    '["craft"~"food|bakery|confectionery|beverage"]',
    '["office"~"wholesale|distributor|distribution"]',
    '["shop"~"wholesale"]',
    '["man_made"="works"]',
)

_INDUSTRY_OSM_FILTERS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("clinic", ('["amenity"~"clinic|hospital|doctors|dentist|pharmacy"]', '["healthcare"]')),
    ("medical", ('["amenity"~"clinic|hospital|doctors|dentist|pharmacy"]', '["healthcare"]')),
    ("pharma", ('["amenity"~"pharmacy|clinic"]', '["shop"="chemist"]', '["industrial"~"pharmaceutical"]')),
    ("restaurant", ('["amenity"~"restaurant|cafe|fast_food"]',)),
    ("fmcg", _FMCG_BUYER_OSM_FILTERS),
    ("consumer goods", _FMCG_BUYER_OSM_FILTERS),
    ("beverage", _FMCG_BUYER_OSM_FILTERS),
    ("tea", _FMCG_BUYER_OSM_FILTERS),
    ("spice", _FMCG_BUYER_OSM_FILTERS),
    ("biscuit", _FMCG_BUYER_OSM_FILTERS),
    ("confectionery", _FMCG_BUYER_OSM_FILTERS),
    ("food", _FMCG_BUYER_OSM_FILTERS),
    ("retail", ('["shop"]',)),
    ("ecommerce", ('["shop"]',)),
    ("logistics", ('["office"="logistics"]', '["industrial"~"warehouse|logistics"]')),
    ("warehouse", ('["industrial"~"warehouse|logistics"]', '["building"="warehouse"]')),
    ("manufacturing", ('["industrial"]', '["craft"]', '["man_made"="works"]')),
    ("textile", ('["industrial"]', '["craft"]', '["shop"~"clothes|fabric"]')),
)
_DEFAULT_OSM_FILTERS = ('["shop"]', '["office"]', '["amenity"~"clinic|hospital|restaurant|bank"]', '["industrial"]')


_NON_COMPANY_TAG_KEYS = ("railway", "public_transport", "highway", "power", "aeroway", "waterway")
_NON_COMPANY_CRAFTS = {
    "electrician", "car_repair", "plumber", "carpenter", "painter", "hvac", "locksmith",
    "tailor", "shoemaker", "photographer", "key_cutter", "roofer", "gardener", "cleaning",
}
_NON_COMPANY_SHOPS = {"car_repair", "car", "motorcycle", "hairdresser", "beauty", "tailor", "mobile_phone"}
_NON_COMPANY_AMENITIES = {
    "place_of_worship", "school", "college", "university", "kindergarten", "police", "fire_station",
    "bus_station", "parking", "toilets", "bench", "fuel", "grave_yard", "courthouse", "townhall",
}
_NON_COMPANY_NAME_RE = re.compile(
    r"\b(grid station|sub ?station|railway station|bus (stop|stand|terminal)|masjid|mosque|"
    r"jamia|madrasa|school|college|university|police|graveyard|workshop|mechanic|electrician|"
    r"car (ac )?repair|auto (electric|repair))\b",
    re.IGNORECASE,
)


def _osm_non_company_reason(tags: dict[str, Any], name: str) -> str | None:
    """Positive evidence that an OSM element is infrastructure/a service trade, not a buyer company."""
    for key in _NON_COMPANY_TAG_KEYS:
        if tags.get(key):
            return f"osm_non_company:{key}"
    if str(tags.get("craft") or "").lower() in _NON_COMPANY_CRAFTS:
        return "osm_non_company:service_trade"
    if str(tags.get("shop") or "").lower() in _NON_COMPANY_SHOPS:
        return "osm_non_company:consumer_shop"
    if str(tags.get("amenity") or "").lower() in _NON_COMPANY_AMENITIES:
        return "osm_non_company:public_amenity"
    if _NON_COMPANY_NAME_RE.search(name):
        return "osm_non_company:name"
    return None


def _osm_filters_for_industry(industry: str | None) -> tuple[str, ...]:
    lowered = (industry or "").strip().lower()
    if not lowered:
        return _DEFAULT_OSM_FILTERS
    for key, filters in _INDUSTRY_OSM_FILTERS:
        if key in lowered:
            return filters
    return _DEFAULT_OSM_FILTERS


def _build_overpass_query(
    bbox: tuple[float, float, float, float],
    filters: tuple[str, ...],
    limit: int,
    *,
    compact: bool = False,
) -> str:
    south, west, north, east = bbox
    clauses = []
    for f in filters:
        clauses.append(f'  node{f}["name"]({south},{west},{north},{east});')
        clauses.append(f'  way{f}["name"]({south},{west},{north},{east});')
    body = "\n".join(clauses)
    if compact:
        # Verified-only campaigns need only tags/geometry for the deterministic
        # B2B gate. Avoiding full element metadata and bounding the response
        # reduces Overpass work for large city bboxes; legacy queries remain
        # byte-for-byte unchanged through the default branch below.
        return f"[out:json][timeout:15];\n(\n{body}\n);\nout tags center {max(10, min(limit * 2, 80))};"
    return f"[out:json][timeout:25];\n(\n{body}\n);\nout meta center {max(10, min(limit * 3, 200))};"


class OverpassRemarkError(RuntimeError):
    """Overpass answered HTTP 200 but reported a server-side runtime error/timeout."""


class OSMOverpassSource(BaseSource):
    """Layer J: Free OpenStreetMap (Nominatim + Overpass) local business discovery."""

    code = "LAYER_J_OSM"
    name = "OpenStreetMap Local Business Discovery"
    layer = 5
    reliability = 0.84

    def _endpoint_urls(self, query_params: dict[str, Any]) -> tuple[str, ...]:
        cooldowns: dict[str, float] = self.__dict__.setdefault("_endpoint_cooldowns", {})
        now = time.monotonic()
        healthy = [u for u in OVERPASS_API_URLS if cooldowns.get(u, 0.0) <= now]
        cooling = [u for u in OVERPASS_API_URLS if cooldowns.get(u, 0.0) > now]
        return (*healthy, *cooling)

    def _mark_endpoint(self, endpoint: str, ok: bool) -> None:
        cooldowns: dict[str, float] = self.__dict__.setdefault("_endpoint_cooldowns", {})
        if ok:
            cooldowns.pop(endpoint, None)
        else:
            cooldowns[endpoint] = time.monotonic() + _ENDPOINT_COOLDOWN_SECONDS

    async def _geocode_bbox(self, city: str, country: str) -> tuple[float, float, float, float] | None:
        cache_key = f"bbox:{city.lower()}:{country.lower()}"
        cached = self.cache.get("osm_discovery", cache_key)
        if cached and len(cached) == 4:
            return tuple(float(x) for x in cached)  # type: ignore[return-value]

        await self.rate_limiter.acquire("nominatim", 4)
        q = f"{city}, {country}".strip(", ")
        async with httpx.AsyncClient(timeout=15.0, headers={"User-Agent": _USER_AGENT}, trust_env=False) as client:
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
        source_errors = query_params.setdefault("_source_errors", [])
        endpoint_urls = self._endpoint_urls(query_params)

        discovered: list[RawCompany] = []
        seen: set[str] = set()

        for city in cities:
            if len(discovered) >= limit:
                break
            cache_key = f"{current_org_id()}:{city.lower()}:{country.lower()}:{(industry or '').lower()}:{limit}"
            cached_result = self.cache.get("osm_discovery", cache_key)
            if isinstance(cached_result, dict) and "elements" in cached_result:
                elements = cached_result.get("elements") or []
                retrieved_at = cached_result.get("retrieved_at")
            else:
                elements = cached_result
                retrieved_at = None
            answered_url = OVERPASS_API_URL
            if elements is None:
                request_source_url = NOMINATIM_SEARCH_URL
                try:
                    bbox = await self._geocode_bbox(city, country)
                    if not bbox:
                        record_call("osm", "discovery", ProviderStatus.EMPTY)
                        append_run_provenance(
                            query_params,
                            build_provenance_record(
                                source=self.code,
                                status="EMPTY",
                                source_url=NOMINATIM_SEARCH_URL,
                                source_record_date=None,
                                license_note=_OSM_LICENSE_NOTE,
                                parser_version=_OSM_PARSER_VERSION,
                            ),
                        )
                        continue
                    # One small query per tag filter: a single union over a whole
                    # city bbox runs 15-40s on public mirrors and silently returns
                    # an empty body with a "runtime error" remark when it hits the
                    # server-side timeout. Small queries finish in seconds.
                    overpass_error: Exception | None = None
                    answered_endpoint = OVERPASS_API_URL
                    merged: list[dict[str, Any]] = []
                    merged_ids: set[tuple[str, Any]] = set()
                    for filter_index, tag_filter in enumerate(filters):
                        ov_query = _build_overpass_query(
                            bbox,
                            (tag_filter,),
                            limit,
                            compact=bool(query_params.get("verified_only")),
                        )
                        filter_elements: list[dict[str, Any]] | None = None
                        endpoint_urls = self._endpoint_urls(query_params)
                        for endpoint_index, endpoint in enumerate(endpoint_urls):
                            request_source_url = endpoint
                            try:
                                await self.rate_limiter.acquire("overpass", 4)
                                async with httpx.AsyncClient(timeout=_OVERPASS_TIMEOUT, headers={"User-Agent": _USER_AGENT}, trust_env=False) as client:
                                    resp = await client.post(endpoint, data={"data": ov_query})
                                    resp.raise_for_status()
                                    payload = resp.json() or {}
                                remark = str(payload.get("remark") or "")
                                if remark and any(m in remark.lower() for m in ("runtime error", "timed out", "out of memory")):
                                    raise OverpassRemarkError(remark)
                                filter_elements = payload.get("elements") or []
                                retrieved_at = datetime.now(timezone.utc).isoformat()
                                answered_endpoint = endpoint
                                self._mark_endpoint(endpoint, True)
                                break
                            except Exception as exc:
                                overpass_error = exc
                                self._mark_endpoint(endpoint, False)
                                response = getattr(exc, "response", None)
                                provider_status = (
                                    ProviderStatus.RATE_LIMITED
                                    if response is not None and response.status_code == 429
                                    else ProviderStatus.ERROR
                                )
                                record_call("osm", "discovery", provider_status)
                                source_errors.append({
                                    "source": self.code,
                                    "status": response.status_code if response is not None else 0,
                                    "error": f"{type(exc).__name__}: {exc}",
                                    "endpoint": endpoint,
                                })
                                append_run_provenance(
                                    query_params,
                                    build_provenance_record(
                                        source=self.code,
                                        status=provider_status.value,
                                        source_url=endpoint,
                                        source_record_date=None,
                                        license_note=_OSM_LICENSE_NOTE,
                                        parser_version=_OSM_PARSER_VERSION,
                                        error=f"{type(exc).__name__}: {exc}",
                                    ),
                                )
                                if endpoint_index == len(endpoint_urls) - 1 and not merged and filter_index == 0:
                                    raise
                        if filter_elements is None:
                            # Every mirror failed for this later filter; keep what
                            # earlier filters already returned (errors stay visible).
                            break
                        for el in filter_elements:
                            key = (str(el.get("type")), el.get("id"))
                            if key not in merged_ids:
                                merged_ids.add(key)
                                merged.append(el)
                        if len(merged) >= max(10, limit * 3):
                            break
                    elements = merged
                    answered_url = answered_endpoint
                    self.cache.set(
                        "osm_discovery",
                        cache_key,
                        {"elements": elements, "retrieved_at": retrieved_at},
                        ttl_seconds=86400 * 3,
                    )
                except Exception as exc:
                    response = getattr(exc, "response", None)
                    provider_status = (
                        ProviderStatus.RATE_LIMITED
                        if response is not None and response.status_code == 429
                        else ProviderStatus.ERROR
                    )
                    record_call("osm", "discovery", provider_status)
                    append_run_provenance(
                        query_params,
                        build_provenance_record(
                            source=self.code,
                            status=provider_status.value,
                            source_url=request_source_url,
                            source_record_date=None,
                            license_note=_OSM_LICENSE_NOTE,
                            parser_version=_OSM_PARSER_VERSION,
                            error=f"{type(exc).__name__}: {exc}",
                        ),
                    )
                    raise
                record_call("osm", "discovery", ProviderStatus.OK if elements else ProviderStatus.EMPTY)

            if not elements:
                append_run_provenance(
                    query_params,
                    build_provenance_record(
                        source=self.code,
                        status="EMPTY",
                        source_url=answered_url,
                        source_record_date=None,
                        license_note=_OSM_LICENSE_NOTE,
                        parser_version=_OSM_PARSER_VERSION,
                        retrieved_at=retrieved_at,
                    ),
                )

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

                non_company = _osm_non_company_reason(tags, name)
                if non_company:
                    rejected.append({"name": name, "source_url": source_url, "reason": non_company})
                    continue

                raw_data = {"osm_tags": tags, "osm_id": el_id, "osm_type": el_type}
                raw_data["target_criteria"] = {
                    "city": city,
                    "country": country,
                    "industry": industry,
                }
                candidate_dict = {
                    "name": name,
                    "website": website,
                    "domain": domain,
                    "source_url": source_url,
                    "primary_source": self.code,
                    "source_reliability": self.reliability,
                    "raw_data": raw_data,
                    "description": " ".join(str(v) for v in tags.values() if isinstance(v, str)),
                }
                accepted, reason = (
                    is_verified_sales_company_candidate(candidate_dict)
                    if query_params.get("verified_only")
                    else is_sales_company_candidate(candidate_dict, sales_only=sales_only)
                )
                if not accepted:
                    rejected.append({"name": name, "source_url": source_url, "reason": reason or "rejected"})
                    continue

                seen.add(dedupe_key)
                area = str(tags.get("addr:suburb") or tags.get("addr:neighbourhood") or "").strip() or None
                attach_provenance(
                    raw_data,
                    build_provenance_record(
                        source=self.code,
                        status="OK",
                        source_url=source_url,
                        source_record_date=tags.get("timestamp") or el.get("timestamp"),
                        license_note=_OSM_LICENSE_NOTE,
                        parser_version=_OSM_PARSER_VERSION,
                        retrieved_at=retrieved_at,
                    ),
                )
                discovered.append(
                    RawCompany(
                        name=name,
                        normalized_name=normalize_name(name),
                        domain=domain,
                        website=website,
                        industry=tags.get("shop") or tags.get("amenity") or tags.get("industrial"),
                        city=str(tags.get("addr:city") or "").strip() or None,
                        area=area,
                        country=str(tags.get("addr:country") or "").strip() or "",
                        main_phone=phone,
                        main_email=email,
                        primary_source=self.code,
                        source_url=source_url,
                        source_urls=[source_url],
                        source_reliability=self.reliability,
                        raw_data=raw_data,
                    )
                )

        return discovered[:limit]

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        return company, []
