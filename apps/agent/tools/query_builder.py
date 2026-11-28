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

COUNTRY_SEARCH_CODES: dict[str, str] = {
    "pakistan": "pk",
    "united arab emirates": "ae",
    "uae": "ae",
    "saudi arabia": "sa",
    "united kingdom": "gb",
    "uk": "gb",
    "great britain": "gb",
    "united states": "us",
    "usa": "us",
    "canada": "ca",
    "australia": "au",
    "india": "in",
    "bangladesh": "bd",
    "qatar": "qa",
    "kuwait": "kw",
    "oman": "om",
    "bahrain": "bh",
    "singapore": "sg",
    "malaysia": "my",
    "turkey": "tr",
    "south africa": "za",
}


def country_search_code(country: str | None) -> str | None:
    value = (country or "").strip().lower()
    if len(value) == 2 and value.isalpha():
        return value
    return COUNTRY_SEARCH_CODES.get(value)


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
        country: str | None = None,
    ) -> list[str]:
        country_term = (country or self.country).strip()
        is_pakistan = country_search_code(country_term) == "pk"
        city_term = (city or ("Karachi" if is_pakistan else "")).strip()
        ind_term = (industry or "manufacturing distribution").strip()
        queries: list[str] = []

        if area and city_term:
            queries.append(f'"{ind_term}" companies "{area}" "{city_term}" {country_term}')
        else:
            hubs = PAKISTAN_INDUSTRIAL_HUBS.get(city_term.lower(), []) if is_pakistan else []
            location = f" in {city_term}" if city_term else ""
            queries.append(f'{ind_term} companies{location} {country_term} contact website')
            for hub in hubs[:2]:
                queries.append(f'{ind_term} "{hub}" {city_term} {country_term}')

        if service_focus:
            queries.append(f'{ind_term} {city_term} "{service_focus}" {country_term}')

        if keywords:
            kw_part = " ".join(str(k).strip() for k in keywords if str(k).strip())
            if kw_part:
                queries.append(f'{ind_term} {city_term} {kw_part} {country_term}')

        return list(dict.fromkeys(queries))

    def chamber_queries(self, industry: str | None = None, city: str | None = None) -> list[str]:
        city_term = (city or "Karachi").strip()
        ind_term = (industry or "").strip()
        return [
            f'site:kcci.com.pk {ind_term} {city_term}'.strip(),
            f'site:fpcci.org.pk {ind_term} {city_term}'.strip(),
            f'"SITE Association of Industry" OR "KATI" {ind_term} {city_term}'.strip(),
        ]

    def social_business_queries(
        self,
        company_name: str,
        city: str | None = None,
        country: str | None = None,
    ) -> list[str]:
        country_term = (country or self.country).strip()
        city_term = (city or country_term).strip()
        return [
            f'site:facebook.com "{company_name}" {city_term} {country_term} official OR business',
            f'site:instagram.com "{company_name}" {city_term} {country_term}',
        ]

    def job_intent_queries(
        self,
        company_name: str,
        city: str | None = None,
        country: str | None = None,
    ) -> list[str]:
        country_term = (country or self.country).strip()
        city_term = (city or "").strip()
        location = " ".join(part for part in (city_term, country_term) if part)
        queries = [f'"{company_name}" hiring ERP OR SAP OR finance OR sales OR warehouse {location}'.strip()]
        if country_search_code(country_term) == "pk":
            queries.insert(0, f'site:rozee.pk "{company_name}" {city_term}'.strip())
        return queries

    def dm_search_queries(
        self,
        company_name: str,
        domain: str | None = None,
        country: str | None = None,
    ) -> list[str]:
        country_term = (country or self.country).strip()
        queries = [
            f'"{company_name}" CEO OR "Managing Director" OR CFO OR "IT Manager" {country_term}',
            f'site:linkedin.com/company "{company_name}"',
        ]
        if domain:
            queries.insert(0, f'site:{domain} leadership OR management OR team OR contact')
        return queries
