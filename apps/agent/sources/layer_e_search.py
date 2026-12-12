from __future__ import annotations

import asyncio
from typing import Any

import httpx

from config import settings
from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.identity_matcher import extract_domain, normalize_name
from tools.list_expander import expand_list_pages
from tools.lead_quality import is_sales_company_candidate
from tools.page_facts import is_disallowed_company_domain
from tools.query_builder import QueryBuilder, country_search_code
from tools.provider_policy import guard, is_allowed
from tools.run_context import (
    ProviderStatus,
    current_org_id,
    describe_exception,
    record_call,
    status_from_exception,
)

SERPER_ENDPOINT = "https://google.serper.dev/search"
TAVILY_ENDPOINT = "https://api.tavily.com/search"
BRAVE_ENDPOINT = "https://api.search.brave.com/res/v1/web/search"


class SearchEngineSource(BaseSource):
    """Layer E (Layer 5): Serper.dev Google Search + Tavily/Brave backup with rate limiter & 3-day cache."""

    code = "LAYER_E_SEARCH"
    name = "Web Search Intelligence (Serper & Tavily)"
    layer = 5
    reliability = 0.80

    def __init__(self, query_builder: QueryBuilder | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.query_builder = query_builder or QueryBuilder()

    async def search(
        self,
        query: str,
        num: int = 10,
        country_code: str | None = None,
    ) -> list[dict[str, Any]]:
        search_code = country_search_code(country_code)
        cache_key = f"{current_org_id()}:{query.lower().strip()}:{num}:{search_code or 'global'}"
        serper_key = settings.SERPER_API_KEY.strip()
        tavily_key = settings.TAVILY_API_KEY.strip()
        # Brave's terms forbid storing results, which this pipeline does.
        brave_key = settings.BRAVE_SEARCH_API_KEY.strip() if settings.BRAVE_STORAGE_PERMITTED else ""
        configured = (("serper", serper_key), ("tavily", tavily_key), ("brave", brave_key))
        for provider, key in configured:
            if key and not is_allowed(provider):
                guard(provider, "search")
        serper_key = serper_key if is_allowed("serper") else ""
        tavily_key = tavily_key if is_allowed("tavily") else ""
        brave_key = brave_key if is_allowed("brave") else ""
        cached = self.cache.get("search_results", cache_key) if any((serper_key, tavily_key, brave_key)) else None
        if cached is not None:
            return cached

        results: list[dict[str, Any]] = []
        if not any(key for _, key in configured):
            record_call("web_search", "search", ProviderStatus.NOT_CONFIGURED)

        if serper_key:
            await self.rate_limiter.acquire("serper", settings.SERPER_REQUESTS_PER_MINUTE)
            try:
                async with httpx.AsyncClient(timeout=12.0) as client:
                    search_payload = {"q": query, "hl": "en", "num": num}
                    if search_code:
                        search_payload["gl"] = search_code
                    if not guard("serper", "search"):
                        return []
                    resp = await client.post(
                        SERPER_ENDPOINT,
                        headers={"X-API-KEY": serper_key, "Content-Type": "application/json"},
                        json=search_payload,
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    for item in data.get("organic", []):
                        if item.get("link"):
                            results.append(
                                {
                                    "title": item.get("title", ""),
                                    "link": item.get("link", ""),
                                    "snippet": item.get("snippet", ""),
                                    "provider": "serper",
                                }
                            )
                record_call("serper", "search", ProviderStatus.OK if results else ProviderStatus.EMPTY)
            except Exception as exc:
                record_call("serper", "search", status_from_exception(exc))
                self.logger.warning("serper_search_failed", query=query, error=describe_exception(exc))

        if not results and tavily_key:
            await self.rate_limiter.acquire("tavily", settings.TAVILY_REQUESTS_PER_MINUTE)
            try:
                async with httpx.AsyncClient(timeout=12.0) as client:
                    if not guard("tavily", "search"):
                        return []
                    resp = await client.post(
                        TAVILY_ENDPOINT,
                        headers={
                            "Authorization": f"Bearer {tavily_key}",
                            "Content-Type": "application/json",
                        },
                        json={
                            "query": query,
                            "search_depth": "basic",
                            "topic": "general",
                            "max_results": min(max(int(num), 1), 20),
                        },
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    for item in data.get("results", []):
                        if item.get("url"):
                            results.append(
                                {
                                    "title": item.get("title", ""),
                                    "link": item.get("url", ""),
                                    "snippet": item.get("content", ""),
                                    "provider": "tavily",
                                }
                            )
                record_call("tavily", "search", ProviderStatus.OK if results else ProviderStatus.EMPTY)
            except Exception as exc:
                record_call("tavily", "search", status_from_exception(exc))
                self.logger.warning("tavily_search_failed", query=query, error=describe_exception(exc))

        if not results and brave_key:
            await self.rate_limiter.acquire("brave", settings.BRAVE_REQUESTS_PER_MINUTE)
            try:
                async with httpx.AsyncClient(timeout=12.0) as client:
                    if not guard("brave", "search"):
                        return []
                    resp = await client.get(
                        BRAVE_ENDPOINT,
                        headers={"X-Subscription-Token": brave_key, "Accept": "application/json"},
                        params={"q": query, "count": num},
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    for item in data.get("web", {}).get("results", []):
                        if item.get("url"):
                            results.append(
                                {
                                    "title": item.get("title", ""),
                                    "link": item.get("url", ""),
                                    "snippet": item.get("description", ""),
                                    "provider": "brave",
                                }
                            )
                record_call("brave", "search", ProviderStatus.OK if results else ProviderStatus.EMPTY)
            except Exception as exc:
                record_call("brave", "search", status_from_exception(exc))
                self.logger.warning("brave_search_failed", query=query, error=describe_exception(exc))

        if results:
            self.cache.set("search_results", cache_key, results)
        return results

    NON_COMPANY_DOMAINS = {
        "scribd.com",
        "revenuebase.ai",
        "pharmaceuticalsreview.com",
        "linkedin.com",
        "pk.linkedin.com",
        "facebook.com",
        "instagram.com",
        "youtube.com",
        "twitter.com",
        "x.com",
        "wikipedia.org",
        "crunchbase.com",
        "zoominfo.com",
        "dnb.com",
        "glassdoor.com",
        "indeed.com",
        "rozee.pk",
        "mustakbil.com",
        "yellowpages.pk",
        "clutch.co",
        "goodfirms.co",
    }

    @staticmethod
    def _select_balanced_queries(queries: list[str], limit: int) -> list[str]:
        """Select up to `limit` queries evenly across the full list so later hubs and families run."""
        if limit <= 0 or not queries:
            return []
        if len(queries) <= limit:
            return list(queries)
        if limit == 1:
            return [queries[0]]
        last_index = len(queries) - 1
        indices = sorted({round(i * last_index / (limit - 1)) for i in range(limit)})
        return [queries[i] for i in indices]

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        queries = query_params.get("queries") or self.query_builder.discovery_queries(
            industry=query_params.get("industry"),
            business_type=query_params.get("business_types") or query_params.get("business_type"),
            city=query_params.get("city"),
            area=query_params.get("area"),
            provinces=query_params.get("provinces"),
            cities=query_params.get("cities"),
            areas=query_params.get("areas"),
            country=query_params.get("country"),
            sales_only=bool(query_params.get("sales_only", True)),
        )
        limit = int(query_params.get("limit") or 10)
        discovered: list[RawCompany] = []
        seen_domains: set[str] = set()
        list_pages: list[str] = []

        # Keep the waterfall bounded while allowing each selected location/area to
        # contribute without starving later hubs or keyword families.
        location_count = (
            len(query_params.get("cities") or [])
            + len(query_params.get("provinces") or [])
            + len(query_params.get("areas") or [])
        )
        requested_cap = int(query_params.get("max_queries") or 0)
        query_limit = min(10, max(4, requested_cap or (location_count + 2)))
        async def search_query(query: str) -> list[dict[str, Any]]:
            return await self.search(
                query,
                num=max(limit * 2, 10),
                country_code=query_params.get("country_code") or query_params.get("country"),
            )

        semaphore = asyncio.Semaphore(3)

        async def bounded_search(query: str) -> list[dict[str, Any]]:
            async with semaphore:
                return await search_query(query)

        query_batch = self._select_balanced_queries(queries, query_limit)
        skipped_queries = [q for q in queries if q not in query_batch]
        if skipped_queries:
            query_params["_skipped_queries"] = skipped_queries
        query_results = await asyncio.gather(
            *(bounded_search(query) for query in query_batch),
            return_exceptions=True,
        )
        for q, result in zip(query_batch, query_results):
            hits = [] if isinstance(result, Exception) else result
            for hit in hits:
                link = hit.get("link", "").strip()
                if not link:
                    continue
                domain = extract_domain(link)
                if (
                    not domain
                    or domain in seen_domains
                    or domain in self.NON_COMPANY_DOMAINS
                    or any(domain.endswith(f".{d}") for d in self.NON_COMPANY_DOMAINS)
                    or is_disallowed_company_domain(domain)
                ):
                    continue
                seen_domains.add(domain)
                title = (hit.get("title") or domain).split("|")[0].split("-")[0].strip()
                candidate = {
                    "name": title,
                    "normalized_name": normalize_name(title),
                    "domain": domain,
                    "website": f"https://{domain}",
                    "country": query_params.get("country") or "Pakistan",
                    "primary_source": self.code,
                    "source_url": link,
                }
                accepted, rejection_reason = is_sales_company_candidate(
                    candidate,
                    sales_only=bool(query_params.get("sales_only", True)),
                )
                if not accepted:
                    query_params.setdefault("_rejected_candidates", []).append(
                        {"name": title, "domain": domain, "reason": rejection_reason or "sales_quality_filter"}
                    )
                    list_pages.append(link)
                    continue
                discovered.append(
                    RawCompany(
                        **candidate,
                        source_urls=[link],
                        source_reliability=self.reliability,
                        raw_data={"search_snippet": hit.get("snippet", ""), "query": q},
                    )
                )
                if len(discovered) >= limit:
                    return discovered

        if settings.SCRAPER_EXPAND_LIST_PAGES and list_pages:
            expanded = await expand_list_pages(
                list_pages[:3],
                limit=limit - len(discovered),
                seen_domains=seen_domains,
                country=query_params.get("country") or "Pakistan",
                source_code=self.code,
                reliability=self.reliability,
                sales_only=bool(query_params.get("sales_only", True)),
            )
            discovered.extend(
                company for company in expanded
                if not is_disallowed_company_domain(company.domain or company.website)
            )
        return discovered

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        country = getattr(company, "country", None) or "Pakistan"
        hits = await self.search(
            f'"{company.name}" {company.city or country} {country}',
            num=5,
            country_code=country,
        )
        signals: list[BusinessSignal] = []
        for hit in hits[:3]:
            link = hit.get("link", "").strip()
            snippet = hit.get("snippet", "").strip()
            if not link or not snippet:
                continue
            signals.append(
                BusinessSignal(
                    signal=snippet[:220],
                    signal_type="WEB_SEARCH_MENTION",
                    source_url=link,
                    source_type=self.code,
                    source_layer=self.layer,
                    source_reliability=self.reliability,
                    raw_text=snippet,
                )
            )
        return company, signals
