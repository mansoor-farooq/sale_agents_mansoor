import asyncio

from tools.scraper import parse_html_content
from datetime import datetime, timedelta, timezone
from io import BytesIO

import openpyxl

from models.company import EnrichedCompany, RawCompany
from models.enums import DiscoveryMode
from sources.layer_b_fbr import assess_fbr_invoicing_need, parse_fbr_atl_xlsx
from sources.layer_c_chambers import import_directory_rows
from sources.layer_e_search import SearchEngineSource
from sources.layer_f_social import analyze_ordering_method
from sources.layer_h_jobs import map_job_text_to_signals
from sources.waterfall import SourceWaterfall
from tools.cache_manager import CACHE_TTL_DAYS, CacheManager
from tools.query_builder import QueryBuilder
from tools.rate_limiter import RateLimiter


def test_cache_manager_ttls_and_refresh_check():
    assert CACHE_TTL_DAYS["company_profile"] == 30
    assert CACHE_TTL_DAYS["email_verification"] == 75
    assert CACHE_TTL_DAYS["fbr_atl"] == 7
    assert CACHE_TTL_DAYS["search_results"] == 3

    cache = CacheManager(redis_url="redis://127.0.0.1:59999")
    cache.set("search_results", "k1", {"hits": 2})
    assert cache.get("search_results", "k1") == {"hits": 2}

    fresh = (datetime.now(timezone.utc) - timedelta(days=5)).isoformat()
    stale = (datetime.now(timezone.utc) - timedelta(days=35)).isoformat()
    assert CacheManager.should_refresh_company(fresh) is False
    assert CacheManager.should_refresh_company(stale) is True
    assert CacheManager.should_refresh_company(None) is True


def test_cache_clear_all_removes_local_fallback_entries():
    cache = CacheManager(redis_url="redis://127.0.0.1:59999")
    cache.set("search_results", "stale", {"hits": 1})
    cache.set("email_verification", "stale@example.com", {"status": "UNVERIFIED"})
    removed = CacheManager.clear_all(["search_results"])
    assert removed >= 1
    assert cache.get("search_results", "stale") is None
    assert cache.get("email_verification", "stale@example.com") is not None
    CacheManager.clear_all()


def test_rate_limiter_in_memory_acquire():
    rl = RateLimiter(redis_url="redis://127.0.0.1:59999")
    asyncio.run(rl.acquire("serper", rpm=60))


def test_query_builder_pakistan_hubs():
    qb = QueryBuilder()
    queries = qb.discovery_queries(industry="Pharmaceuticals", city="Karachi", area="Korangi")
    assert any("Korangi" in q and "Karachi" in q for q in queries)
    job_queries = qb.job_intent_queries("Indus Care", "Karachi")
    assert any("rozee.pk" in q for q in job_queries)


def test_query_builder_multi_service_and_geography():
    qb = QueryBuilder()
    queries = qb.discovery_queries(
        industry="FMCG distribution",
        country="Pakistan",
        provinces=["Sindh", "Punjab"],
        cities=["Karachi", "Lahore"],
        areas=["SITE", "Korangi"],
    )
    assert any('"SITE"' in query and '"Karachi"' in query for query in queries)
    assert any('"Korangi"' in query for query in queries)


def test_query_builder_keyword_signals_include_location_without_crashing():
    qb = QueryBuilder()
    queries = qb.discovery_queries(
        industry="Pharmaceuticals",
        country="Pakistan",
        cities=["Karachi"],
        keywords=["FBR Active Taxpayer List", "Field sales hiring"],
    )
    assert any("Karachi" in query and "FBR Active Taxpayer List" in query for query in queries)


def test_query_builder_sales_only_excludes_non_sales_pages():
    queries = QueryBuilder().discovery_queries(
        industry="FMCG",
        city="Karachi",
        sales_only=True,
    )

    assert queries
    assert all("-jobs" in query and "-directory" in query for query in queries)


def test_search_discovery_sales_only_filters_non_company_pages(monkeypatch):
    async def fake_search(self, query, num=10, country_code=None):
        return [
            {
                "title": "Top 18 FMCG Companies in Pakistan",
                "link": "https://bionixus.com/fmcg-companies-pakistan",
                "snippet": "List of companies",
            },
            {
                "title": "Indus Care Pharmaceuticals",
                "link": "https://induscarepharma.com.pk/about",
                "snippet": "Official company website",
            },
        ]

    monkeypatch.setattr(SearchEngineSource, "search", fake_search)
    source = SearchEngineSource()
    discovered = asyncio.run(
        source.discover(
            {
                "industry": "Pharmaceuticals",
                "cities": ["Karachi"],
                "service_focuses": ["FBR invoicing"],
                "sales_only": True,
                "limit": 5,
            }
        )
    )

    assert [item.domain for item in discovered] == ["induscarepharma.com.pk"]


def test_fbr_xlsx_parser_and_need_assessment():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["NTN", "Business Name", "ATL Status", "STRN"])
    ws.append(["4128903-4", "Indus Care Pharma", "ACTIVE", "3277876123456"])
    buf = BytesIO()
    wb.save(buf)

    rows = parse_fbr_atl_xlsx(buf.getvalue())
    assert len(rows) == 1
    assert rows[0].ntn == "4128903-4"
    assert rows[0].is_sales_tax_registered is True

    sig = assess_fbr_invoicing_need(rows[0], EnrichedCompany(name="Indus Care Pharma", source_url="https://indus.pk"))
    assert sig is not None
    assert sig.service == "FBR_INVOICING"
    assert sig.signal_type == "TAX_REGISTRY"


def test_social_ordering_and_job_signal_map():
    assert analyze_ordering_method("DM to order or WhatsApp 0300-1234567") == "MANUAL_DM_WHATSAPP"
    assert analyze_ordering_method("Shop now add to cart online") == "WEBSITE_ECOMMERCE"

    sigs = map_job_text_to_signals(
        "Looking for FBR e-invoicing and Warehouse Manager",
        source_url="https://www.rozee.pk/job/999",
    )
    services = {s.service for s in sigs}
    assert "FBR_INVOICING" in services
    assert "WMS" in services
    assert all(s.signal_type == "JOB_POSTING_SPECIFIC" for s in sigs)


def test_waterfall_source_import_and_enrichment():
    imported = import_directory_rows(
        [{"name": "Korangi Logistics Pvt Ltd", "city": "Karachi", "phone": "0300-8241901"}]
    )
    assert len(imported) == 1
    assert imported[0].main_phone == "+923008241901"

    wf = SourceWaterfall()
    discovered = asyncio.run(
        wf.discover_companies(
            DiscoveryMode.SOURCE_IMPORT,
            {"import_rows": [{"name": "Korangi Logistics", "city": "Karachi"}], "limit": 5},
        )
    )
    assert len(discovered) == 1
    assert isinstance(discovered[0], RawCompany)


def test_scraper_extracts_structured_address_and_public_contacts():
    page = parse_html_content(
        "https://example.pk/contact",
        '''<html><head><script type="application/ld+json">
        {"@type":"Organization","name":"Example","address":{"streetAddress":"12 Main Road","addressLocality":"Karachi","addressCountry":"Pakistan"},"telephone":"+92 21 1234567"}
        </script></head><body><a href="mailto:info@example.pk">Email</a></body></html>''',
    )

    assert page.addresses == ["12 Main Road, Karachi, Pakistan"]
    assert "info@example.pk" in page.emails


def test_query_builder_includes_landhi_and_all_karachi_hubs():
    queries = QueryBuilder().discovery_queries(industry="FMCG", city="Karachi")
    joined = " | ".join(queries)
    assert "SITE Industrial Area" in joined
    assert "Korangi Industrial Area" in joined
    assert "Landhi" in joined
    assert "Port Qasim" in joined


def test_query_builder_interleaves_multiple_cities_round_robin():
    queries = QueryBuilder().discovery_queries(industry="FMCG", cities=["Karachi", "Lahore"])
    # Both cities get their main query before any city's hub queries consume the batch.
    assert "Karachi" in queries[0]
    assert "Lahore" in queries[1]


def test_balanced_query_selection_keeps_tail_families_and_records_skipped():
    from sources.layer_e_search import SearchEngineSource

    queries = [f"q{i}" for i in range(10)]
    selected = SearchEngineSource._select_balanced_queries(queries, 4)
    assert len(selected) == 4
    assert selected[0] == "q0"
    assert selected[-1] == "q9"
    assert len(set(selected)) == 4
