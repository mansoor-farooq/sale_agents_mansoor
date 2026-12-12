"""Offline integration fixture for the free-only public-source campaign path."""

import asyncio
from datetime import datetime, timedelta, timezone
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

from bs4 import BeautifulSoup

from agents.a1_discovery import DiscoveryAgent
from agents.a2_identity import IdentityResolutionAgent
from agents.a3_research import CompanyContactResearchAgent, CompanyResearchAgent
from agents.a5_dm_finder import DecisionMakerFinderAgent
from agents.a6_enrichment import ContactEnrichmentAgent
from agents.a7_verification import VerificationAgent
from agents.a8_scorer import LeadScoringAgent
from config import settings
from models.company import RawCompany
from models.enums import DiscoveryMode
from orchestrator.nodes import CompanyFitGateAgent
from sources.layer_a_internal import InternalDBSource
from sources.layer_j_osm import OSMOverpassSource
from sources.layer_l_wikidata import WikidataCandidateSource
from sources.waterfall import SourceWaterfall
from sources import layer_g_website
from tools import domain_resolver, email_verify, scraper
from tools.provider_policy import FREE_ONLY_LOCKDOWN, KNOWN_PROVIDER_NAMES
from tools.rate_limiter import RateLimiter
from tools.run_context import ProviderStatus, record_call, run_scope
from tools.scraper import ScrapedPage
from tools.source_guard import SourceGuard


NOW = datetime.now(timezone.utc) - timedelta(minutes=5)
ORG_ID = "offline-campaign-tenant"
ADDRESS = "100 Food Street, Karachi, Pakistan"
PHONE = "+92 21 1234567"
ROLE_BLOCK = "Ayesha Khan - Managing Director"


class MemoryCache:
    def __init__(self):
        self.values = {}

    def get(self, namespace, key, *_args, **_kwargs):
        return self.values.get((namespace, key))

    def set(self, namespace, key, value, **_kwargs):
        self.values[(namespace, key)] = value


class MemoryRateLimiter:
    async def acquire(self, *_args, **_kwargs):
        return None


class FakeCompanyDB:
    def get_existing_companies(self, _org_id):
        return []


class MemoryQuota:
    def __init__(self):
        self.calls = 0

    async def reserve(self, _cap, _rpm):
        self.calls += 1
        return "RESERVED"


class NeverCalledGemini:
    def __init__(self):
        self.ainvoke = AsyncMock()


def _source_row(code):
    return {
        "code": code,
        "isActive": True,
        "killSwitch": False,
        "permissionStatus": "APPROVED",
        "healthStatus": "HEALTHY",
    }


def _candidate(*, name, domain, source, source_url):
    return RawCompany(
        name=name,
        normalized_name=name.casefold(),
        domain=domain,
        website=f"https://{domain}/",
        full_address=ADDRESS,
        main_phone=PHONE,
        country="Pakistan",
        industry="Beverages",
        business_type="Manufacturer",
        primary_source=source,
        source_url=source_url,
        source_urls=[source_url, f"https://{domain}/"],
        source_reliability=0.9,
        raw_data={"source_observation": source},
    )


def _about_page(domain, name):
    facts = (
        f"We distribute beverages across Pakistan. "
        f"Head office is located in Karachi. {ADDRESS} {PHONE}"
    )
    jsonld = {
        "@context": "https://schema.org",
        "@type": "Corporation",
        "name": name,
        "industry": "Beverages",
        "businessType": "Manufacturer",
        "address": {"addressLocality": "Karachi"},
    }
    html = (
        f'<html><head><title>{name}</title><meta property="og:site_name" content="{name}">'
        f'<script type="application/ld+json">{json.dumps(jsonld)}</script></head>'
        f"<body><p>{facts}</p></body></html>"
    )
    soup = BeautifulSoup(html, "html.parser")
    from tools.page_facts import extract_claims, jsonld_nodes

    text = soup.get_text(" ", strip=True)
    claims = extract_claims(
        f"https://{domain}/about", soup, jsonld_nodes(soup), text, NOW.isoformat()
    )
    claims = [claim for claim in claims if claim.get("field") != "operation"]
    claims.append({
        "field": "operation",
        "value": "beverages across Pakistan",
        "source_url": f"https://{domain}/about",
        "passage": "We distribute beverages across Pakistan.",
        "fetched_at": NOW.isoformat(),
        "method": "company_statement",
    })
    page = ScrapedPage(
        url=f"https://{domain}/about",
        final_url=f"https://{domain}/about",
        status_code=200,
        title=name,
        text=text,
        raw_html=html,
        claims=claims,
        retrieved_at=NOW.isoformat(),
        clean_markdown=text,
    )
    page.observed_at = NOW.isoformat()
    return page


def _contact_page(domain, name):
    email = f"ayesha.khan@{domain}"
    html = (
        f"<html><body><section><p>{ROLE_BLOCK}</p>"
        f'<a href="mailto:{email}">{email}</a></section></body></html>'
    )
    soup = BeautifulSoup(html, "html.parser")
    from tools.page_facts import extract_claims, jsonld_nodes

    text = soup.get_text(" ", strip=True)
    claims = extract_claims(
        f"https://{domain}/team", soup, jsonld_nodes(soup), text, NOW.isoformat()
    )
    page = ScrapedPage(
        url=f"https://{domain}/team",
        final_url=f"https://{domain}/team",
        status_code=200,
        title=f"{name} leadership",
        text=text,
        raw_html=html,
        claims=claims,
        retrieved_at=NOW.isoformat(),
        clean_markdown=text,
    )
    page.observed_at = NOW.isoformat()
    return page


def _policy():
    return {
        "id": "offline-confirmed-fmcg",
        "version": 1,
        "confirmed": True,
        "cities": ["Karachi"],
        "industries": ["Beverages"],
        "business_types": ["Manufacturer"],
        "target_services": ["ORDER_BOOKING"],
        "operational_terms": ["beverages across Pakistan"],
        "min_employees": None,
        "max_employees": None,
        "named_person_required": False,
    }


def test_osm_wikidata_to_a8_campaign_path_is_offline_free_and_source_backed(monkeypatch):
    assert FREE_ONLY_LOCKDOWN is True
    osm = _candidate(
        name="OSM Beverage Works",
        domain="osm-beverage.example.test",
        source="LAYER_J_OSM",
        source_url="https://www.openstreetmap.org/node/1001",
    )
    wikidata = _candidate(
        name="Wikidata Beverage Works",
        domain="wikidata-beverage.example.test",
        source="LAYER_L_WIKIDATA",
        source_url="https://www.wikidata.org/entity/Q1001",
    )
    candidates = {osm.domain: osm, wikidata.domain: wikidata}
    pages = {
        domain: [_about_page(domain, company.name), _contact_page(domain, company.name)]
        for domain, company in candidates.items()
    }
    crawl_calls = []
    mx_domains = []
    cache = MemoryCache()
    rate_limiter = MemoryRateLimiter()
    waterfall = SourceWaterfall(cache=cache, rate_limiter=rate_limiter)
    waterfall.layer_a.discover = AsyncMock(return_value=[])
    monkeypatch.setattr(OSMOverpassSource, "discover", AsyncMock(return_value=[osm]))
    monkeypatch.setattr(WikidataCandidateSource, "discover", AsyncMock(return_value=[wikidata]))
    monkeypatch.setattr(SourceGuard, "report_event", AsyncMock())
    monkeypatch.setattr(domain_resolver, "_DEFAULT_CACHE", cache)
    monkeypatch.setattr(domain_resolver, "_DEFAULT_RATE_LIMITER", rate_limiter)
    monkeypatch.setattr(scraper, "scrape_url", AsyncMock(
        side_effect=lambda url, **_kwargs: pages[url.split("/")[2]][0]
    ))
    monkeypatch.setattr(layer_g_website, "scrape_url", AsyncMock(
        side_effect=lambda url, **_kwargs: pages[url.split("/")[2]][0]
    ))

    async def fake_crawl(start_url, **kwargs):
        domain = start_url.split("/")[2]
        site_pages = pages[domain]
        selected_pages = site_pages if kwargs.get("official_paths") else site_pages[:1]
        crawl_calls.append((start_url, [page.url for page in selected_pages]))
        return SimpleNamespace(
            pages=selected_pages,
            not_read=[],
            stopped_because=None,
            unvisited=0,
            complete=True,
            summary=lambda: {"pages_read": [p.url for p in selected_pages], "not_read": []},
        )

    monkeypatch.setattr(layer_g_website, "crawl_site", fake_crawl)
    monkeypatch.setattr(email_verify, "_check_mx_sync", lambda domain: (mx_domains.append(domain) or True, "mx_found"))
    monkeypatch.setattr(settings, "GEMINI_DAILY_CALL_CAP", 0)
    monkeypatch.setattr(settings, "GEMINI_RPM", 0)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
    monkeypatch.setattr(settings, "ZEROBOUNCE_API_KEY", "")
    monkeypatch.setattr(settings, "ZEROBOUNCE_API_KEY_FALLBACK", "")
    quota = MemoryQuota()
    monkeypatch.setattr("tools.llm._DEFAULT_GEMINI_QUOTA_COUNTER", quota)
    gemini = NeverCalledGemini()
    monkeypatch.setattr("tools.llm.LLMClient._build_chat_model", lambda _self: gemini)

    source_configs = [
        _source_row("LAYER_A_INTERNAL"),
        _source_row("LAYER_G_WEBSITE"),
        _source_row("LAYER_J_OSM"),
        _source_row("LAYER_L_WIKIDATA"),
    ]
    config = {
        "skip_db_persist": True,
        "salesOnly": True,
        "free_only": True,
        "enableOsm": True,
        "enableWikidata": True,
        "country": "Pakistan",
        "cities": ["Karachi"],
        "limit": 5,
    }

    with run_scope(ORG_ID) as ledger:
        discovered = asyncio.run(waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            {**config, "org_id": ORG_ID},
            source_configs=source_configs,
        ))
        assert {row.primary_source for row in discovered} == {"LAYER_J_OSM", "LAYER_L_WIKIDATA"}
        assert all(row.source_url and row.website for row in discovered)

        a1 = asyncio.run(DiscoveryAgent(waterfall=waterfall)._aexecute({
            "org_id": ORG_ID, "mode": DiscoveryMode.CROSS_SELL.value,
            "config": config, "source_configs": source_configs,
        }))
        a2 = asyncio.run(IdentityResolutionAgent(db=FakeCompanyDB())._aexecute({
            "org_id": ORG_ID, "raw_companies": a1["raw_companies"],
        }))
        assert all(item["raw_data"]["domain_resolution"]["status"] == "PASS"
                   for item in a2["deduplicated_companies"])

        research_state = {
            "org_id": ORG_ID,
            "config": config,
            "icp_policy": _policy(),
            "source_configs": source_configs,
            "deduplicated_companies": a2["deduplicated_companies"],
        }
        a3 = asyncio.run(CompanyResearchAgent(waterfall=waterfall, cache=cache)._aexecute(research_state))
        gate = asyncio.run(CompanyFitGateAgent()._aexecute({
            **research_state, **a3,
        }))
        assert len(gate["contact_eligible_company_keys"]) == 2, json.dumps(gate["company_fit_by_company"], indent=2)
        assert all(item["status"] == "PASS" for item in gate["company_fit_by_company"].values())

        contact_state = asyncio.run(CompanyContactResearchAgent(
            waterfall=waterfall, cache=cache
        )._aexecute({**research_state, **gate}))
        common_state = {**research_state, **gate, **contact_state,
                        "config": {**config, "free_only": True}}
        for company in common_state["enriched_companies"]:
            contacts = company["raw_data"]["website_contacts"]
            assert contacts
            assert all(item.get("source_url") and item.get("observed_at") and item.get("excerpts")
                       for item in contacts)
            assert all(item["source_url"].startswith(f"https://{company['domain']}/") for item in contacts)
            assert all("text" not in item for item in company["raw_data"]["evidence_sources"])
            read_urls = company["raw_data"]["website_crawl"]["pages_read"]
            assert all(url.startswith(f"https://{company['domain']}/") for url in read_urls)
            assert not any("/our-management/" in url or "/board-of-directors/" in url for url in read_urls)

        a5 = asyncio.run(DecisionMakerFinderAgent()._aexecute(common_state))
        a6 = asyncio.run(ContactEnrichmentAgent()._aexecute({**common_state, **a5}))
        a7 = asyncio.run(VerificationAgent(cache=cache, rate_limiter=rate_limiter)._aexecute({
            **common_state, **a6,
        }))
        assert len(a7["verification_results"]) == 2
        assert all(item["provider"] == "dns_mx_fallback"
                   and item["status"] == "LIKELY_VALID" for item in a7["verification_results"])
        assert all(dm["full_name"] == "Ayesha Khan" and dm["email_status"] == "LIKELY_VALID"
                   for dm in a7["decision_makers"])

        a8 = asyncio.run(LeadScoringAgent()._aexecute({
            **common_state,
            **a7,
            "opportunities_by_company": {},
            "decision_makers_by_company": a7["decision_makers_by_company"],
            "evidences_by_company": {},
        }))

    assert len(a8["scored_leads"]) == 2
    for lead in a8["scored_leads"]:
        validation = lead["metadata"]["evidenceShadow"]["geminiValidation"]
        assert validation["status"] == "BLOCKED"
        assert all(row["validation_status"] == "PENDING_VALIDATION"
                   for row in validation["verdicts"].values())
    assert quota.calls == 0
    assert gemini.ainvoke.await_count == 0
    assert waterfall.layer_j.discover.await_count == 2
    assert waterfall.layer_l.discover.await_count == 2
    assert scraper.scrape_url.await_count == 2
    assert len(crawl_calls) == 4
    assert len(mx_domains) == 2
    assert not (set(ledger) & KNOWN_PROVIDER_NAMES)
    assert {company["primary_source"] for company in a3["enriched_companies"]} == {
        "LAYER_J_OSM", "LAYER_L_WIKIDATA",
    }
