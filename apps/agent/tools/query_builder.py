from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable


PAKISTAN_INDUSTRIAL_HUBS: dict[str, list[str]] = {
    "karachi": ["SITE Industrial Area", "Korangi Industrial Area", "Landhi", "Port Qasim", "KATI", "DHA", "Clifton", "Shahrah-e-Faisal"],
    "lahore": ["Sundar Industrial Estate", "Kot Lakhpat", "Quaid-e-Azam Industrial Estate", "Gulberg", "DHA Lahore"],
    "islamabad": ["I-9 Industrial Area", "I-10 Industrial Area", "Blue Area"],
    "rawalpindi": ["Rawat Industrial Estate", "Chaklala"],
    "faisalabad": ["FIEDMC", "M3 Industrial City", "Khurrianwala"],
    "sialkot": ["Sialkot Tannery Zone", "Sialkot Export Processing Zone"],
}


@dataclass
class QueryBuilder:
    """Builds targeted Pakistan B2B discovery, registry, social, and job-intent search queries."""

    country: str = "Pakistan"

    def discovery_queries(
        self,
        industry: str | None = None,
        city: str | None = None,
        area: str | None = None,
        keywords: Iterable[str] | None = None,
        service_focus: str | None = None,
    ) -> list[str]:
        city_term = (city or "Karachi").strip()
        ind_term = (industry or "manufacturing distribution").strip()
        queries: list[str] = []

        if area:
            queries.append(f'"{ind_term}" companies "{area}" "{city_term}" {self.country}')
        else:
            hubs = PAKISTAN_INDUSTRIAL_HUBS.get(city_term.lower(), [])
            queries.append(f'{ind_term} companies in {city_term} {self.country} contact website')
            for hub in hubs[:2]:
                queries.append(f'{ind_term} "{hub}" {city_term} {self.country}')

        if service_focus:
            queries.append(f'{ind_term} {city_term} "{service_focus}" OR ERP OR distributor')

        if keywords:
            kw_part = " ".join(str(k).strip() for k in keywords if str(k).strip())
            if kw_part:
                queries.append(f'{ind_term} {city_term} {kw_part} {self.country}')

        return list(dict.fromkeys(queries))

    def chamber_queries(self, industry: str | None = None, city: str | None = None) -> list[str]:
        city_term = (city or "Karachi").strip()
        ind_term = (industry or "").strip()
        return [
            f'site:kcci.com.pk {ind_term} {city_term}'.strip(),
            f'site:fpcci.org.pk {ind_term} {city_term}'.strip(),
            f'"SITE Association of Industry" OR "KATI" {ind_term} {city_term}'.strip(),
        ]

    def social_business_queries(self, company_name: str, city: str | None = None) -> list[str]:
        city_term = (city or "Pakistan").strip()
        return [
            f'site:facebook.com "{company_name}" {city_term} official OR business',
            f'site:instagram.com "{company_name}" {city_term}',
        ]

    def job_intent_queries(self, company_name: str, city: str | None = None) -> list[str]:
        city_term = (city or "").strip()
        return [
            f'site:rozee.pk "{company_name}" {city_term}'.strip(),
            f'"{company_name}" hiring ERP OR SAP OR FBR OR "Order Booker" OR warehouse {city_term}'.strip(),
        ]

    def dm_search_queries(self, company_name: str, domain: str | None = None) -> list[str]:
        queries = [
            f'"{company_name}" CEO OR "Managing Director" OR CFO OR "IT Manager" Pakistan',
            f'site:linkedin.com/company "{company_name}"',
        ]
        if domain:
            queries.insert(0, f'site:{domain} leadership OR management OR team OR contact')
        return queries
