from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

import httpx

from models.company import RawCompany
from sources.base import BaseSource, append_run_provenance, attach_provenance, build_provenance_record
from tools.identity_matcher import extract_domain, normalize_name
from tools.geography import MISMATCH, evaluate_geography, target_geography
from tools.run_context import ProviderStatus, current_org_id, record_call

WIKIDATA_SPARQL_URL = "https://query.wikidata.org/sparql"
_USER_AGENT = "sale-agents-wikidata-discovery/1.0 (+https://infotech.com.pk)"
_LICENSE_NOTE = "Wikidata structured data is available under CC0 1.0 Universal."
_PARSER_VERSION = "wikidata-sparql-v1"
_QUERY_VERSION = "v3"
_ENTITY_ID_RE = re.compile(r"^Q[1-9]\d*$")
_OWNER_CONFIRMED_FMCG_TERMS = (
    "tea",
    "spices",
    "beverages",
    "food",
    "biscuits",
    "confectionery",
    "consumer goods",
    "fmcg",
)
_EXCLUDED_SERVICE_INDUSTRY_RE = (
    "online food ordering|food delivery|restaurant|catering|retail|grocery|"
    "supermarket|hospitality|hotel|cafe|food ordering"
)


def _valid_http_url(value: str) -> bool:
    try:
        parsed = urlsplit(value)
        return parsed.scheme in {"http", "https"} and bool(parsed.hostname) and not parsed.username and not parsed.password
    except ValueError:
        return False


def _entity_id(uri: str) -> str | None:
    parts = urlsplit(uri)
    if parts.scheme not in {"http", "https"} or parts.netloc.lower() != "www.wikidata.org":
        return None
    match = re.fullmatch(r"/entity/(Q[1-9]\d*)", parts.path)
    return match.group(1) if match else None


_COUNTRY_QIDS: dict[str, str] = {
    "pakistan": "Q843",
    "united arab emirates": "Q878",
    "uae": "Q878",
    "saudi arabia": "Q851",
    "united kingdom": "Q145",
    "uk": "Q145",
    "united states": "Q30",
    "usa": "Q30",
}


def _normalize_industry_terms(raw_terms: Any) -> tuple[str, ...]:
    values = raw_terms if isinstance(raw_terms, (list, tuple, set)) else [raw_terms]
    terms: set[str] = set()
    for value in values:
        if not isinstance(value, str):
            continue
        terms.update(term.strip().casefold() for term in value.split(",") if term.strip())
    # `FMCG` is an owner-confirmed campaign shorthand. Expand only that exact
    # shorthand into the approved Wikidata label vocabulary; these remain
    # query terms, never observed company facts.
    if terms == {"fmcg"}:
        terms.update(_OWNER_CONFIRMED_FMCG_TERMS)
    return tuple(sorted(terms))


def _industry_clause(industry_terms: tuple[str, ...]) -> str:
    if not industry_terms:
        return "OPTIONAL { ?company wdt:P452 ?industry . ?industry rdfs:label ?industryLabel . FILTER(LANG(?industryLabel) = \"en\") }"
    literals = " || ".join(
        f"CONTAINS(LCASE(STR(?industryLabel)), {json.dumps(term)})"
        for term in industry_terms
    )
    return (
        "?company wdt:P452 ?industry . ?industry rdfs:label ?industryLabel . "
        f"FILTER(LANG(?industryLabel) = \"en\" && ({literals}) "
        f"&& !REGEX(LCASE(STR(?industryLabel)), \"{_EXCLUDED_SERVICE_INDUSTRY_RE}\"))"
    )


def _build_query(country: str, limit: int, industry_terms: tuple[str, ...] = ()) -> str:
    country_literal = json.dumps(country)
    industry_clause = _industry_clause(industry_terms)
    qid = _COUNTRY_QIDS.get(country.strip().casefold())
    if qid:
        return f'''PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX schema: <http://schema.org/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX bd: <http://www.bigdata.com/rdf#>
SELECT DISTINCT ?company ?companyLabel ?website ?countryLabel ?industryLabel ?hqLabel ?hqAdminLabel ?sourceRecordDate WHERE {{
  ?company wdt:P17 wd:{qid} ; wdt:P856 ?website .
  {{ ?company wdt:P31 wd:Q4830453 . }}
  UNION
  {{ ?company wdt:P31 wd:Q783794 . }}
  UNION
  {{ ?company wdt:P31 wd:Q43229 . }}
  BIND({country_literal} AS ?countryLabel)
  {industry_clause}
  OPTIONAL {{ ?company wdt:P159 ?hq . ?hq rdfs:label ?hqLabel . FILTER(LANG(?hqLabel) = "en")
             OPTIONAL {{ ?hq wdt:P131 ?hqAdmin . ?hqAdmin rdfs:label ?hqAdminLabel . FILTER(LANG(?hqAdminLabel) = "en") }} }}
  OPTIONAL {{ ?company schema:dateModified ?sourceRecordDate . }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en" . ?company rdfs:label ?companyLabel . }}
}}
LIMIT {limit}'''
    return f'''PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX schema: <http://schema.org/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX bd: <http://www.bigdata.com/rdf#>
SELECT DISTINCT ?company ?companyLabel ?website ?countryLabel ?industryLabel ?hqLabel ?hqAdminLabel ?sourceRecordDate WHERE {{
  ?company wdt:P31/wdt:P279* wd:Q43229 ; wdt:P17 ?country ; wdt:P856 ?website .
  ?country rdfs:label ?countryLabel .
  FILTER(LANG(?countryLabel) = "en" && LCASE(STR(?countryLabel)) = LCASE({country_literal}))
  {industry_clause}
  OPTIONAL {{ ?company wdt:P159 ?hq . ?hq rdfs:label ?hqLabel . FILTER(LANG(?hqLabel) = "en")
             OPTIONAL {{ ?hq wdt:P131 ?hqAdmin . ?hqAdmin rdfs:label ?hqAdminLabel . FILTER(LANG(?hqAdminLabel) = "en") }} }}
  OPTIONAL {{ ?company schema:dateModified ?sourceRecordDate . }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en" . ?company rdfs:label ?companyLabel . }}
}}
LIMIT {limit}'''


class WikidataCandidateSource(BaseSource):
    """Layer L: batched company candidates from Wikidata's CC0 structured data."""

    code = "LAYER_L_WIKIDATA"
    name = "Wikidata Structured Company Candidates"
    layer = 12
    reliability = 0.72

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        country = str(query_params.get("country") or "Pakistan").strip()
        limit = max(1, min(int(query_params.get("limit") or 50), 100))
        raw_terms = query_params.get("industries")
        if raw_terms is None:
            raw_terms = query_params.get("industry_terms", query_params.get("industry"))
        if not raw_terms:
            icp_policy = query_params.get("icp_policy")
            if isinstance(icp_policy, dict):
                raw_terms = icp_policy.get("industries")
        industry_terms = _normalize_industry_terms(raw_terms)
        cache_key = f"{_QUERY_VERSION}:{current_org_id()}:{country.casefold()}:{limit}:{'|'.join(industry_terms)}"
        cached = self.cache.get("wikidata_candidates", cache_key)
        if cached is not None:
            return [RawCompany(**item) for item in cached]

        retrieved_at = datetime.now(timezone.utc).isoformat()
        try:
            await self.rate_limiter.acquire("wikidata", 10)
            async with httpx.AsyncClient(
                timeout=30.0,
                headers={"User-Agent": _USER_AGENT, "Accept": "application/sparql-results+json"},
                trust_env=False,
            ) as client:
                response = await client.get(
                    WIKIDATA_SPARQL_URL,
                    params={"query": _build_query(country, limit, industry_terms), "format": "json"},
                )
                response.raise_for_status()
                bindings = (response.json() or {}).get("results", {}).get("bindings", [])
        except Exception as exc:
            response = getattr(exc, "response", None)
            provider_status = (
                ProviderStatus.RATE_LIMITED
                if response is not None and response.status_code == 429
                else ProviderStatus.ERROR
            )
            record_call("wikidata", "discovery", provider_status)
            append_run_provenance(
                query_params,
                build_provenance_record(
                    source=self.code,
                    status=provider_status.value,
                    source_url=WIKIDATA_SPARQL_URL,
                    source_record_date=None,
                    license_note=_LICENSE_NOTE,
                    parser_version=_PARSER_VERSION,
                    error=f"{type(exc).__name__}: {exc}",
                    retrieved_at=retrieved_at,
                ),
            )
            raise

        companies: list[RawCompany] = []
        seen: set[str] = set()
        # One company can come back on several rows (one per HQ/admin label);
        # collect every place label first so a later row cannot be ignored.
        place_labels: dict[str, list[str]] = {}
        for binding in bindings:
            cid = _entity_id(str((binding.get("company") or {}).get("value") or ""))
            if not cid:
                continue
            for key in ("hqLabel", "hqAdminLabel"):
                label = str((binding.get(key) or {}).get("value") or "").strip()
                if label and label not in place_labels.setdefault(cid, []):
                    place_labels[cid].append(label)
        target_geo = target_geography(query_params)
        for binding in bindings:
            entity_uri = str((binding.get("company") or {}).get("value") or "")
            company_id = _entity_id(entity_uri)
            name = str((binding.get("companyLabel") or {}).get("value") or "").strip()
            website = str((binding.get("website") or {}).get("value") or "").strip()
            observed_country = str((binding.get("countryLabel") or {}).get("value") or "").strip()
            industry = str((binding.get("industryLabel") or {}).get("value") or "").strip() or None
            source_record_date = (binding.get("sourceRecordDate") or {}).get("value")
            if not company_id or not _ENTITY_ID_RE.fullmatch(company_id) or not name or not observed_country:
                continue
            if observed_country.casefold() != country.casefold() or not _valid_http_url(website):
                continue
            domain = extract_domain(website)
            if not domain or domain in seen:
                continue
            geo_labels = place_labels.get(company_id, [])
            geo_status, geo_reason = evaluate_geography(target_geo, address_texts=geo_labels)
            if geo_status == MISMATCH:
                query_params.setdefault("_rejected_candidates", []).append(
                    {"name": name, "source_url": f"https://www.wikidata.org/entity/{company_id}", "reason": f"geography_mismatch: {geo_reason}"}
                )
                continue
            seen.add(domain)
            source_url = f"https://www.wikidata.org/entity/{company_id}"
            raw_data: dict[str, Any] = {
                "wikidata": {
                    "entity_id": company_id,
                    "official_website": website,
                    "country": observed_country,
                    "industry": industry,
                    "source_record_date": source_record_date,
                    "headquarters_labels": geo_labels,
                }
            }
            attach_provenance(
                raw_data,
                build_provenance_record(
                    source=self.code,
                    status="OK",
                    source_url=source_url,
                    source_record_date=source_record_date,
                    license_note=_LICENSE_NOTE,
                    parser_version=_PARSER_VERSION,
                    retrieved_at=retrieved_at,
                ),
            )
            companies.append(
                RawCompany(
                    name=name,
                    normalized_name=normalize_name(name),
                    domain=domain,
                    website=website,
                    industry=industry,
                    country=observed_country,
                    primary_source=self.code,
                    source_url=source_url,
                    source_urls=[source_url, website],
                    source_reliability=self.reliability,
                    raw_data=raw_data,
                )
            )

        record_call("wikidata", "discovery", ProviderStatus.OK if companies else ProviderStatus.EMPTY)
        if not companies:
            append_run_provenance(
                query_params,
                build_provenance_record(
                    source=self.code,
                    status="EMPTY",
                    source_url=WIKIDATA_SPARQL_URL,
                    source_record_date=None,
                    license_note=_LICENSE_NOTE,
                    parser_version=_PARSER_VERSION,
                    retrieved_at=retrieved_at,
                ),
            )
        self.cache.set(
            "wikidata_candidates",
            cache_key,
            [company.model_dump(mode="json") for company in companies],
            ttl_seconds=7 * 86400,
        )
        return companies
