from __future__ import annotations

from typing import Any

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from sources.layer_e_search import SearchEngineSource
from tools.query_builder import QueryBuilder

SIGNAL_MAP: dict[str, dict[str, Any]] = {
    "fbr": {"service": "FBR_INVOICING", "label": "Hiring for FBR/tax billing automation"},
    "sales tax": {"service": "FBR_INVOICING", "label": "Hiring for sales tax invoicing/compliance"},
    "e-invoicing": {"service": "FBR_INVOICING", "label": "Hiring for digital e-invoicing"},
    "sap": {"service": "ERP_INTEGRATION", "label": "Hiring SAP/ERP specialist"},
    "odoo": {"service": "ERP_INTEGRATION", "label": "Hiring Odoo/ERP specialist"},
    "erp": {"service": "ERP_INTEGRATION", "label": "Hiring ERP implementation or support role"},
    "warehouse": {"service": "WMS", "label": "Hiring warehouse/inventory operations staff"},
    "inventory": {"service": "WMS", "label": "Hiring inventory control / stock operations"},
    "supply chain": {"service": "WMS", "label": "Hiring supply chain / depot management"},
    "order booker": {"service": "ORDER_BOOKING", "label": "Hiring field Order Bookers / TSOs"},
    "field sales": {"service": "ORDER_BOOKING", "label": "Hiring field sales / distribution reps"},
    "territory sales": {"service": "ORDER_BOOKING", "label": "Hiring Territory Sales Officers"},
    "ecommerce": {"service": "ECOMMERCE", "label": "Hiring e-commerce / digital store manager"},
    "e-commerce": {"service": "ECOMMERCE", "label": "Hiring e-commerce / online sales role"},
    "flutter": {"service": "MOBILE_APP", "label": "Hiring mobile application developer"},
    "android": {"service": "MOBILE_APP", "label": "Hiring Android mobile developer"},
    "devops": {"service": "CLOUD_INFRA", "label": "Hiring DevOps / cloud infrastructure engineer"},
    "aws": {"service": "CLOUD_INFRA", "label": "Hiring AWS / cloud engineer"},
    "software engineer": {"service": "CUSTOM_SOFTWARE", "label": "Hiring custom software engineering talent"},
}


def map_job_text_to_signals(
    text: str,
    source_url: str,
    source_type: str = "LAYER_H_JOBS",
) -> list[BusinessSignal]:
    """Map observed job posting text to JOB_POSTING_SPECIFIC BusinessSignals via SIGNAL_MAP."""
    lower = (text or "").lower()
    if not lower or not source_url:
        return []
    matched_services: set[str] = set()
    signals: list[BusinessSignal] = []
    for keyword, meta in SIGNAL_MAP.items():
        if keyword in lower and meta["service"] not in matched_services:
            matched_services.add(meta["service"])
            signals.append(
                BusinessSignal(
                    signal=meta["label"],
                    signal_type="JOB_POSTING_SPECIFIC",
                    service=meta["service"],
                    source_url=source_url,
                    source_type=source_type,
                    source_layer=8,
                    source_reliability=0.82,
                    raw_text=text[:300],
                    confidence=0.88,
                )
            )
    return signals


class JobSignalsSource(BaseSource):
    """Layer H (Layer 8): Rozee.pk & job intent signal discovery with 7-day cache."""

    code = "LAYER_H_JOBS"
    name = "Hiring & Tech Intent Signals (Rozee / Mustakbil)"
    layer = 8
    reliability = 0.82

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
        cache_key = f"{company.domain or company.normalized_name}".lower()
        cached = self.cache.get("job_signals", cache_key)
        if cached is not None:
            return company, [BusinessSignal(**item) for item in cached]

        signals: list[BusinessSignal] = []
        raw_jobs = company.raw_data.get("job_postings") or []
        for jp in raw_jobs:
            url = jp.get("source_url") or company.source_url
            txt = f"{jp.get('title', '')} {jp.get('description', '')}"
            signals.extend(map_job_text_to_signals(txt, source_url=url, source_type=self.code))

        if not signals:
            country = getattr(company, "country", None) or "Pakistan"
            for q in self.query_builder.job_intent_queries(company.name, company.city, country):
                hits = await self.search_source.search(q, num=3, country_code=country)
                for hit in hits:
                    link = hit.get("link", "")
                    txt = f"{hit.get('title', '')} {hit.get('snippet', '')}"
                    signals.extend(map_job_text_to_signals(txt, source_url=link, source_type=self.code))

        if any(s.service == "ORDER_BOOKING" for s in signals):
            company.has_field_sales_team = True
        if any(s.service == "WMS" for s in signals):
            company.has_warehouse = True

        self.cache.set("job_signals", cache_key, [s.model_dump(mode="json") for s in signals])
        return company, signals
