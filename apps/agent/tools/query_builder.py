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
        business_type: str | Iterable[str] | None = None,
        city: str | None = None,
        area: str | None = None,
        keywords: Iterable[str] | None = None,
        provinces: Iterable[str] | None = None,
        cities: Iterable[str] | None = None,
        areas: Iterable[str] | None = None,
        country: str | None = None,
        sales_only: bool = False,
    ) -> list[str]:
        """Queries describe the buyer. The services we sell are deliberately not an input:
        searching for them finds other sellers of those services."""

        def as_terms(value: str | Iterable[str] | None) -> list[str]:
            if isinstance(value, str):
                return [term.strip() for term in value.split(",") if term.strip()]
            return [str(term).strip() for term in (value or []) if str(term).strip()]

        country_term = (country or self.country).strip()
        is_pakistan = country_search_code(country_term) == "pk"
        ind_term = (industry or "manufacturing distribution").strip()
        business_type_terms = as_terms(business_type)
        buyer_term = " ".join([ind_term, *business_type_terms])
        province_terms = as_terms(provinces)
        city_terms = as_terms(cities) or as_terms(city)
        area_terms = as_terms(areas) or as_terms(area)
        if not city_terms and is_pakistan and not province_terms and not area_terms and city:
            city_terms = [city.strip()]
        queries: list[str] = []

        if area_terms:
            city_context = " ".join(f'"{item}"' for item in city_terms)
            for area_name in area_terms:
                queries.append(f'"{buyer_term}" companies "{area_name}" {city_context} {country_term}'.strip())
        elif city_terms:
            # Round-robin: emit each city's main query first, then interleave all hubs
            # across cities so no city or industrial hub (e.g. Landhi) is starved.
            for city_name in city_terms:
                queries.append(f'{buyer_term} companies in "{city_name}" {country_term} contact website')
            city_hubs = [
                (city_name, PAKISTAN_INDUSTRIAL_HUBS.get(city_name.lower(), []) if is_pakistan else [])
                for city_name in city_terms
            ]
            max_hubs = max((len(h) for _, h in city_hubs), default=0)
            for idx in range(max_hubs):
                for city_name, hubs in city_hubs:
                    if idx < len(hubs):
                        queries.append(f'{buyer_term} "{hubs[idx]}" "{city_name}" {country_term}')
        elif province_terms:
            for province in province_terms:
                queries.append(f'{buyer_term} companies in "{province}" {country_term} contact website')
        else:
            location = f" in {country_term}" if country_term else ""
            queries.append(f'{buyer_term} companies{location} contact website')

        if keywords:
            kw_part = " ".join(str(k).strip() for k in keywords if str(k).strip())
            if kw_part:
                keyword_location = " ".join(city_terms or province_terms or area_terms)
                queries.append(f'{ind_term} {keyword_location} {kw_part} {country_term}'.strip())

        unique_queries = list(dict.fromkeys(queries))
        if sales_only:
            # Keep search focused on company buying prospects, not job boards or
            # directory/list pages. Results are still validated after retrieval.
            unique_queries = [
                f'{query} -jobs -careers -vacancy -pdf -directory -list'.strip()
                for query in unique_queries
            ]
        return unique_queries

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
            f'site:tiktok.com/@ "{company_name}" {city_term} {country_term}',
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
