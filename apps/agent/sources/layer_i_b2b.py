from __future__ import annotations

from typing import Any

import httpx

from config import settings
from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource


class B2BProviderSource(BaseSource):
    """Layer I (Layer 9): Optional Apollo/Hunter enrichment gated by API keys."""

    code = "LAYER_I_B2B"
    name = "Commercial B2B Data Enrichment (Apollo / Hunter)"
    layer = 9
    reliability = 0.85

    @property
    def is_configured(self) -> bool:
        return bool(settings.APOLLO_API_KEY.strip() or settings.HUNTER_API_KEY.strip())

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        return []

    async def search_domain_contacts(self, domain: str) -> list[dict[str, Any]]:
        if not domain:
            return []
        cached = self.cache.get("b2b_provider", domain.lower())
        if cached is not None:
            return cached

        contacts: list[dict[str, Any]] = []
        hunter_key = settings.HUNTER_API_KEY.strip()
        if hunter_key:
            await self.rate_limiter.acquire("b2b", 10)
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    resp = await client.get(
                        "https://api.hunter.io/v2/domain-search",
                        params={"domain": domain, "api_key": hunter_key, "limit": 5},
                    )
                    resp.raise_for_status()
                    data = resp.json().get("data", {})
                    for email_entry in data.get("emails", []):
                        full_name = " ".join(
                            p for p in [email_entry.get("first_name"), email_entry.get("last_name")] if p
                        ).strip()
                        contacts.append(
                            {
                                "full_name": full_name or None,
                                "job_title": email_entry.get("position"),
                                "business_email": email_entry.get("value"),
                                "linkedin_url": email_entry.get("linkedin"),
                                "source_url": f"https://hunter.io/domain-search/{domain}",
                                "source_type": self.code,
                                "confidence": float(email_entry.get("confidence") or 70) / 100.0,
                            }
                        )
            except Exception as exc:
                self.logger.warning("hunter_domain_search_failed", domain=domain, error=str(exc))

        if contacts:
            self.cache.set("b2b_provider", domain.lower(), contacts)
        return contacts

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        if not self.is_configured or not company.domain:
            return company, []
        contacts = await self.search_domain_contacts(company.domain)
        if not contacts:
            return company, []
        company.raw_data["b2b_contacts"] = contacts
        return company, [
            BusinessSignal(
                signal=f"B2B provider returned {len(contacts)} domain contact record(s)",
                signal_type="B2B_ENRICHMENT",
                source_url=contacts[0]["source_url"],
                source_type=self.code,
                source_layer=self.layer,
                source_reliability=self.reliability,
            )
        ]
