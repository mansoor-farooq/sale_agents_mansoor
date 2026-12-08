"""Milestone 1: weak or missing evidence must not become a company fact.

All pages and companies here are synthetic. No test performs a network or DB call.
"""

from __future__ import annotations

import asyncio
from io import BytesIO
from pathlib import Path
import re

import httpx
import openpyxl
import pytest

from agents.a4_opportunity import DEFAULT_SERVICE_CATALOG, ServiceOpportunityAgent
from agents.a5_dm_finder import DecisionMakerFinderAgent
from models.company import EnrichedCompany
from models.enums import DiscoveryMode
from sources.layer_b_fbr import FBRRegistrySource, parse_fbr_atl_xlsx
from sources.layer_d_secp import SECPRegistrySource
from sources.layer_g_website import WebsiteAnalyzerSource
from sources.waterfall import SourceWaterfall
from tools.cache_manager import CacheManager
from tools.db import DatabaseClient
from tools.scraper import ScrapedPage, parse_html_content
from tools.source_guard import (
    SOURCE_CODES,
    build_source_registry,
    source_skip_reason,
    unavailable_source_registry,
)


@pytest.fixture(autouse=True)
def _no_network_no_shared_cache(monkeypatch):
    async def refuse(*args, **kwargs):
        raise AssertionError("test attempted a network call")

    monkeypatch.setattr(httpx.AsyncClient, "send", refuse)
    monkeypatch.setattr(CacheManager, "get", lambda self, *a, **k: None)
    monkeypatch.setattr(CacheManager, "set", lambda self, *a, **k: None)


def _company(**kwargs):
    return EnrichedCompany(name="Example Traders", source_url="https://example.test", **kwargs)


# 1. Registries -------------------------------------------------------------


@pytest.mark.parametrize("source", [FBRRegistrySource, SECPRegistrySource])
def test_registry_makes_no_claim_without_a_verifiable_record(source, monkeypatch):
    # The old checks accepted a cached or page-substring "hit". Neither is proof.
    monkeypatch.setattr(CacheManager, "get", lambda self, *a, **k: {"registered": True, "source_url": "x"})

    company, signals = asyncio.run(source().enrich(_company()))

    assert signals == []
    assert company.fbr_status is None
    assert not company.is_sales_tax_registered
    assert company.source_urls == []


def _xlsx(header, *rows) -> bytes:
    wb = openpyxl.Workbook()
    wb.active.append(header)
    for row in rows:
        wb.active.append(row)
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_fbr_import_does_not_read_inactive_as_active():
    rows = parse_fbr_atl_xlsx(
        _xlsx(["NTN", "Business Name", "ATL Status", "STRN"], ["1", "Example A", "INACTIVE", ""])
    )

    assert rows[0].status == "INACTIVE"
    assert rows[0].is_sales_tax_registered is False


def test_fbr_import_does_not_guess_status_or_strn_from_other_columns():
    rows = parse_fbr_atl_xlsx(
        _xlsx(["NTN", "Business Name", "City", "Phone"], ["1", "Example A", "Karachi", "0300"])
    )

    assert rows[0].status == "UNKNOWN"
    assert rows[0].strn is None
    assert rows[0].is_sales_tax_registered is False


# 2. Technology markers -----------------------------------------------------

VENDOR_PAGE = """<html><body>
<p>We implement SAP B1, Odoo, TallyPrime and Oracle ERP. We build Shopify stores.</p>
<a href="https://www.sap.com/products">SAP</a>
<a href="https://other.test/web/login">Login</a>
<img src="/image/banner.png">
<p>Checkout our services</p>
</body></html>"""


def test_mentions_and_links_are_not_installed_technology():
    page = parse_html_content("https://example.test", VENDOR_PAGE)

    assert page.tech_stack_signals == []  # includes the old "image/" -> Magento match
    assert page.has_ecommerce is False
    assert set(page.system_mentions) == {"SAP", "Odoo", "Tally ERP", "Oracle"}


def test_platform_assets_are_still_detected():
    html = """<html><head><script src="/wp-content/plugins/woocommerce/a.js"></script></head>
    <body><button>Add to cart</button></body></html>"""
    page = parse_html_content("https://example.test", html)

    assert {"WordPress", "WooCommerce"} <= set(page.tech_stack_signals)
    assert page.has_ecommerce is True


def _serve(monkeypatch, page: ScrapedPage):
    async def fake_scrape(url, **kwargs):
        return page

    async def no_wait(*args, **kwargs):
        return None

    monkeypatch.setattr("sources.layer_g_website.scrape_url", fake_scrape)
    monkeypatch.setattr("tools.rate_limiter.RateLimiter.acquire", no_wait)


def test_website_research_never_sets_existing_erp_from_mentions(monkeypatch):
    page = parse_html_content("https://example.test", VENDOR_PAGE)
    _serve(monkeypatch, page)

    company, signals = asyncio.run(WebsiteAnalyzerSource().enrich(_company(website="https://example.test")))

    assert company.existing_erp is None
    assert company.tech_stack_signals == []
    assert {m["system"] for m in company.raw_data["website_system_mentions"]} >= {"SAP", "Odoo"}
    assert [s.service for s in signals] == [None]


# 3. Gap signals ------------------------------------------------------------


def test_undiscovered_website_raises_no_gap():
    company, signals = asyncio.run(WebsiteAnalyzerSource().enrich(_company()))

    assert signals == []
    assert company.raw_data["website_access"] == "NOT_DISCOVERED"


@pytest.mark.parametrize(
    "status,method,expected",
    [
        (403, "robots_blocked", "ROBOTS_DISALLOWED"),
        (429, "httpx", "NOT_ACCESSIBLE"),
        (500, "httpx", "NOT_ACCESSIBLE"),
        (0, "failed", "NOT_ACCESSIBLE"),
    ],
)
def test_unread_website_supports_no_claim(monkeypatch, status, method, expected):
    _serve(monkeypatch, ScrapedPage(url="https://example.test", status_code=status, scrape_method=method))

    company, signals = asyncio.run(WebsiteAnalyzerSource().enrich(_company(website="https://example.test")))

    assert signals == []
    assert company.website_last_analyzed is None
    assert company.raw_data["website_access"] == expected


def test_opportunities_do_not_come_from_unobserved_items():
    neutral = {
        "signal": "Website analyzed (httpx); tech signals: none detected",
        "signal_type": "WEBSITE_ANALYSIS",
        "source_url": "https://example.test",
    }
    agent = ServiceOpportunityAgent()
    company = {"has_website": False, "website_has_ecommerce": False, "has_whatsapp_business": True}

    found = [
        agent._evaluate_service_for_company(service, company, [neutral])
        for service in DEFAULT_SERVICE_CATALOG
    ]

    assert [item.service for item in found if item] == []


# 4. Source controls --------------------------------------------------------


def _row(code, **kwargs):
    return {"code": code, "isActive": True, "killSwitch": False, **kwargs}


def _discover(monkeypatch, configs):
    waterfall = SourceWaterfall()
    called: list[str] = []
    params: dict = {"limit": 5}

    for layer in (waterfall.layer_a, waterfall.layer_b, waterfall.layer_c, waterfall.layer_e):

        async def fake(query_params, code=layer.code):
            called.append(code)
            return []

        monkeypatch.setattr(layer, "discover", fake)

    asyncio.run(waterfall.discover_companies(DiscoveryMode.INDUSTRY_DISCOVERY, params, source_configs=configs))
    return called, params["_source_errors"]


@pytest.mark.parametrize("block", [{"killSwitch": True}, {"isActive": False}])
@pytest.mark.parametrize("code", ["LAYER_E_SEARCH", "LAYER_D_SEARCH"])
def test_blocked_search_source_is_not_called_in_discovery(monkeypatch, block, code):
    called, _ = _discover(monkeypatch, [_row("LAYER_A_INTERNAL"), _row(code, **block)])

    assert called == ["LAYER_A_INTERNAL"]


def test_legacy_code_enables_its_connector(monkeypatch):
    called, _ = _discover(monkeypatch, [_row("LAYER_D_SEARCH")])

    assert called == ["LAYER_E_SEARCH"]


@pytest.mark.parametrize("order", [1, -1])
def test_kill_switch_wins_when_old_and_new_rows_both_exist(order):
    rows = [_row("LAYER_D_SEARCH", killSwitch=True), _row("LAYER_E_SEARCH")][::order]

    assert source_skip_reason(build_source_registry(rows), "LAYER_E_SEARCH") == "kill_switch_active"


def test_unreadable_registry_runs_nothing_and_reports_it(monkeypatch):
    called, errors = _discover(monkeypatch, unavailable_source_registry())

    assert called == []
    assert errors


def test_blocked_search_also_stops_social_research(monkeypatch):
    waterfall = SourceWaterfall()
    called: list[str] = []

    async def fake_enrich(company):
        called.append("social")
        return company, []

    monkeypatch.setattr(waterfall.layer_f, "enrich", fake_enrich)
    configs = [_row("LAYER_F_SOCIAL"), _row("LAYER_E_SEARCH", killSwitch=True)]

    asyncio.run(waterfall.enrich_company(_company(), source_configs=configs))

    assert called == []


def test_db_loader_keeps_blocked_rows_and_signals_read_failure(monkeypatch):
    from contextlib import contextmanager

    @contextmanager
    def unavailable(self):
        yield None

    monkeypatch.setattr(DatabaseClient, "connection", unavailable)

    assert DatabaseClient().get_source_configs("00000000-0000-0000-0000-000000000001") is None


# Source code alignment -----------------------------------------------------


def test_seed_codes_match_connector_codes():
    seed = (Path(__file__).resolve().parents[2] / "api" / "prisma" / "seed.ts").read_text(encoding="utf-8")
    seeded = set(re.findall(r"code: '(LAYER_[A-Z0-9_]+)'", seed))
    waterfall = SourceWaterfall()
    connectors = {getattr(waterfall, f"layer_{letter}").code for letter in "abcdefghi"}

    assert connectors == set(SOURCE_CODES)
    assert seeded == connectors | {"LAYER_H_VERIFICATION"}


# Names ---------------------------------------------------------------------


def test_tenant_roles_do_not_turn_ordinary_words_into_names():
    found = DecisionMakerFinderAgent._extract_from_team_snippets(
        ["https://example.test/about :: please contact our it manager. Ali Raza, it manager"],
        None,
        preferred_roles=["IT Manager"],
    )

    assert [dm.full_name for dm in found] == ["Ali Raza"]
