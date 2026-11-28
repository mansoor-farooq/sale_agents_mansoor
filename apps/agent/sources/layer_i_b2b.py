from __future__ import annotations

from typing import Any

import httpx

from config import settings
from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource


class B2BProviderSource(BaseSource):
    """Layer I (Layer 9): Optional Apollo/Prospeo/CUFinder/Hunter/Datagama enrichment gated by API keys."""

    code = "LAYER_I_B2B"
    name = "Commercial B2B Data Enrichment (Apollo / Prospeo / CUFinder / Hunter)"
    layer = 9
    reliability = 0.85

    @property
    def is_configured(self) -> bool:
        return bool(
            settings.APOLLO_API_KEY.strip()
            or settings.APOLLO_API_KEY_FALLBACK.strip()
            or settings.PROSPEO_API_KEY.strip()
            or settings.CUFINDER_API_KEY.strip()
            or settings.HUNTER_API_KEY.strip()
            or settings.DATAGAMA_API_KEY.strip()
        )

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        return []

    async def _search_apollo(self, domain: str) -> list[dict[str, Any]]:
        apollo_keys = [
            k.strip()
            for k in (settings.APOLLO_API_KEY, settings.APOLLO_API_KEY_FALLBACK)
            if k and k.strip()
        ]
        for idx, apollo_key in enumerate(apollo_keys):
            await self.rate_limiter.acquire("b2b_apollo", 10)
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    resp = await client.post(
                        "https://api.apollo.io/api/v1/mixed_people/api_search",
                        headers={
                            "X-Api-Key": apollo_key,
                            "Content-Type": "application/json",
                        },
                        json={
                            "q_organization_domains_list": [domain],
                            "per_page": 5,
                            "page": 1,
                        },
                    )
                    resp.raise_for_status()
                    people = resp.json().get("people", []) or []
                    contacts: list[dict[str, Any]] = []
                    for person in people:
                        full_name = person.get("name") or " ".join(
                            p for p in [person.get("first_name"), person.get("last_name")] if p
                        ).strip()
                        contacts.append(
                            {
                                "full_name": full_name or None,
                                "job_title": person.get("title"),
                                "business_email": person.get("email"),
                                "linkedin_url": person.get("linkedin_url"),
                                "source_url": person.get("linkedin_url") or f"https://{domain}",
                                "source_type": self.code,
                                "provider": "apollo",
                                "confidence": 0.85,
                            }
                        )
                    if contacts:
                        return contacts
            except Exception as exc:
                self.logger.warning(
                    "apollo_domain_search_failed",
                    domain=domain,
                    key_index=idx,
                    error=str(exc),
                )
        return []

    async def _search_prospeo(self, domain: str) -> list[dict[str, Any]]:
        prospeo_key = settings.PROSPEO_API_KEY.strip()
        if not prospeo_key:
            return []
        await self.rate_limiter.acquire("b2b_prospeo", 10)
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    "https://api.prospeo.io/domain-search",
                    headers={"X-KEY": prospeo_key, "Content-Type": "application/json"},
                    json={"domain": domain},
                )
                resp.raise_for_status()
                payload = resp.json()
                raw_list = (
                    payload.get("response", {}).get("email_list", [])
                    if isinstance(payload.get("response"), dict)
                    else payload.get("email_list", [])
                )
                contacts: list[dict[str, Any]] = []
                for item in (raw_list or [])[:5]:
                    full_name = " ".join(
                        p for p in [item.get("first_name"), item.get("last_name")] if p
                    ).strip()
                    contacts.append(
                        {
                            "full_name": full_name or None,
                            "job_title": item.get("position") or item.get("job_title"),
                            "business_email": item.get("email"),
                            "linkedin_url": item.get("linkedin"),
                            "source_url": item.get("linkedin") or f"https://{domain}",
                            "source_type": self.code,
                            "provider": "prospeo",
                            "confidence": 0.80,
                        }
                    )
                return contacts
        except Exception as exc:
            self.logger.warning("prospeo_domain_search_failed", domain=domain, error=str(exc))
            return []

    async def _search_cufinder(self, domain: str) -> list[dict[str, Any]]:
        cufinder_key = settings.CUFINDER_API_KEY.strip()
        if not cufinder_key:
            return []
        await self.rate_limiter.acquire("b2b_cufinder", 10)
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    "https://api.cufinder.io/v3/companies/email-finder",
                    headers={"x-api-key": cufinder_key, "Content-Type": "application/json"},
                    json={"query": domain},
                )
                resp.raise_for_status()
                data = resp.json().get("data", {})
                emails = data.get("emails", []) if isinstance(data, dict) else []
                contacts: list[dict[str, Any]] = []
                for entry in (emails or [])[:5]:
                    email_val = entry.get("email") if isinstance(entry, dict) else entry
                    if not email_val:
                        continue
                    contacts.append(
                        {
                            "full_name": entry.get("name") if isinstance(entry, dict) else None,
                            "job_title": entry.get("title") if isinstance(entry, dict) else None,
                            "business_email": email_val,
                            "linkedin_url": None,
                            "source_url": f"https://{domain}",
                            "source_type": self.code,
                            "provider": "cufinder",
                            "confidence": 0.78,
                        }
                    )
                return contacts
        except Exception as exc:
            self.logger.warning("cufinder_domain_search_failed", domain=domain, error=str(exc))
            return []

    async def search_domain_contacts(self, domain: str) -> list[dict[str, Any]]:
        if not domain:
            return []
        cached = self.cache.get("b2b_provider", domain.lower())
        if cached is not None:
            for item in cached:
                url = str(item.get("source_url") or "")
                if (
                    "cufinder.io/company/" in url
                    or "prospeo.io/domain-search/" in url
                    or "hunter.io/domain-search/" in url
                    or "app.apollo.io/#/companies" in url
                ):
                    item["source_url"] = item.get("linkedin_url") or f"https://{domain}"
            return cached

        contacts: list[dict[str, Any]] = []
        contacts = await self._search_apollo(domain)

        if not contacts:
            contacts = await self._search_prospeo(domain)

        if not contacts:
            contacts = await self._search_cufinder(domain)

        hunter_key = settings.HUNTER_API_KEY.strip()
        if not contacts and hunter_key:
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
                                "source_url": email_entry.get("linkedin") or f"https://{domain}",
                                "source_type": self.code,
                                "provider": "hunter",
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
        provider_name = str(contacts[0].get("provider") or "B2B provider").upper()
        return company, [
            BusinessSignal(
                signal=f"{provider_name} enriched {len(contacts)} domain contact record(s) for {company.domain}",
                signal_type="B2B_ENRICHMENT",
                source_url=company.website or f"https://{company.domain}",
                source_type=self.code,
                source_layer=self.layer,
                source_reliability=self.reliability,
            )
        ]
