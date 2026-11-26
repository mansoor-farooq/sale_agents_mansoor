from __future__ import annotations

from typing import Any

import httpx

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.identity_matcher import normalize_name

SECP_SEARCH_URL = "https://eservices.secp.gov.pk/eServices/NameSearch"


class SECPRegistrySource(BaseSource):
    """Layer D (Layer 4): SECP public corporate registry validation."""

    code = "LAYER_D_SECP"
    name = "SECP Public Corporate Registry"
    layer = 4
    reliability = 0.90

    async def validate_company(self, name: str, secp_id: str | None = None) -> dict[str, Any] | None:
        cache_key = (secp_id or normalize_name(name)).lower()
        if not cache_key:
            return None
        cached = self.cache.get("fbr_atl", f"secp:{cache_key}")
        if cached is not None:
            return cached

        await self.rate_limiter.acquire("secp", 15)
        try:
            async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
                resp = await client.get(SECP_SEARCH_URL, params={"CompanyName": name})
                if resp.status_code == 200 and normalize_name(name) in resp.text.lower():
                    result = {
                        "registered": True,
                        "secp_id": secp_id,
                        "source_url": str(resp.url),
                    }
                    self.cache.set("fbr_atl", f"secp:{cache_key}", result)
                    return result
        except Exception as exc:
            self.logger.debug("secp_lookup_unavailable", name=name, error=str(exc))
        return None

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        return []

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        res = await self.validate_company(company.name, company.secp_id)
        if not res:
            return company, []

        if res.get("secp_id") and not company.secp_id:
            company.secp_id = res["secp_id"]
        src_url = res["source_url"]
        if src_url not in company.source_urls:
            company.source_urls.append(src_url)

        return company, [
            BusinessSignal(
                signal=f"SECP incorporated company record validated for {company.name}",
                signal_type="CORPORATE_REGISTRY",
                source_url=src_url,
                source_type=self.code,
                source_layer=self.layer,
                source_reliability=self.reliability,
            )
        ]
