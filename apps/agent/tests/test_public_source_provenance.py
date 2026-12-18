from __future__ import annotations

import asyncio
from datetime import date
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
from models.company import EnrichedCompany, RawCompany
from sources.base import build_provenance_record
from sources.layer_b_fbr import FBRRegistrySource
from sources.layer_j_osm import _osm_filters_for_industry
from sources.layer_c_chambers import ChambersDirectorySource, import_directory_rows
from sources.layer_d_secp import SECPRegistrySource
from sources.layer_j_osm import OSMOverpassSource
from sources.layer_l_wikidata import WikidataCandidateSource
from sources.waterfall import SourceWaterfall
from models.enums import DiscoveryMode
from tools.rate_limiter import RateLimiter
from tools.run_context import run_scope
from tools.scraper import OK, ScrapedPage


class MemoryCache:
    def __init__(self):
        self.values = {}

    def get(self, namespace, key):
        return self.values.get((namespace, key))

    def set(self, namespace, key, value, ttl_seconds=None):
        self.values[(namespace, key)] = value


def _response(payload):
    response = MagicMock()
    response.raise_for_status = MagicMock()
    response.json.return_value = payload
    return response


def test_provenance_record_keeps_retrieval_time_separate_from_source_date():
    record = build_provenance_record(
        source="fixture",
        status="OK",
        source_url="https://source.example/record/1",
        source_record_date=date(2025, 11, 30),
        license_note="Fixture terms",
        parser_version="fixture-v1",
    )

    assert set(record) == {
        "source", "status", "source_url", "retrieved_at", "source_record_date",
        "license_note", "parser_version", "error",
    }
    assert record["retrieved_at"] != record["source_record_date"]
    assert record["error"] is None


def test_chamber_campaign_filters_are_target_criteria_not_company_facts():
    cache = MemoryCache()
    limiter = AsyncMock()
    page = ScrapedPage(
        url="https://kcci.example/members",
        final_url="https://kcci.example/members",
        outcome=OK,
        list_candidates=[{"name": "Example Foods", "website": "https://examplefoods.pk"}],
    )
    source = ChambersDirectorySource(cache=cache, rate_limiter=limiter)

    with patch("sources.layer_c_chambers.scrape_url", AsyncMock(return_value=page)):
        rows = asyncio.run(
            source.discover(
                {
                    "city": "Karachi",
                    "industry": "FMCG",
                    "chamber_urls": ["https://kcci.example/members"],
                }
            )
        )

    assert len(rows) == 1
    assert rows[0].city is None
    assert rows[0].industry is None
    assert rows[0].raw_data["target_criteria"] == {"city": "Karachi", "industry": "FMCG"}
    provenance = rows[0].raw_data["provenance"][0]
    assert provenance["source"] == "LAYER_C_CHAMBERS"
    assert provenance["source_url"] == "https://kcci.example/members"
    assert provenance["retrieved_at"] != provenance["source_record_date"]


def test_chamber_explicit_row_city_and_industry_remain_observed_facts():
    rows = import_directory_rows(
        [{"name": "Example Foods", "city": "Hyderabad", "industry": "Food manufacturing"}],
        target_criteria={"city": "Karachi", "industry": "FMCG"},
    )

    assert rows[0].city == "Hyderabad"
    assert rows[0].industry == "Food manufacturing"
    assert rows[0].raw_data["target_criteria"] == {"city": "Karachi", "industry": "FMCG"}


def test_osm_uses_rate_limited_cached_requests_and_records_odbl_attribution():
    cache = MemoryCache()
    limiter = AsyncMock()
    source = OSMOverpassSource(cache=cache, rate_limiter=limiter)
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=_response([{"boundingbox": ["24", "25", "66", "67"]}]))
    client.post = AsyncMock(
        return_value=_response(
            {
                "elements": [
                    {
                        "type": "node",
                        "id": 123,
                        "timestamp": "2025-11-01T00:00:00Z",
                        "tags": {"name": "Sindh Foods", "website": "https://sindhfoods.pk", "addr:city": "Karachi"},
                    }
                ]
            }
        )
    )
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client) as async_client:
        first = asyncio.run(source.discover(params))
        second = asyncio.run(source.discover(dict(params)))

    assert len(first) == len(second) == 1
    assert first[0].industry is None
    assert first[0].city == "Karachi"
    assert first[0].country == ""
    assert first[0].raw_data["target_criteria"] == {"city": "Karachi", "country": "Pakistan", "industry": "food"}
    # One small Overpass query per tag filter (no single heavy union), and the
    # second discover() is served from cache with no further requests.
    filter_count = len(_osm_filters_for_industry("food"))
    assert async_client.call_count == 1 + filter_count
    assert client.get.await_count == 1
    assert client.post.await_count == filter_count
    assert "out meta center" in client.post.await_args.kwargs["data"]["data"]
    assert [call.args for call in limiter.acquire.await_args_list] == [("nominatim", 4)] + [("overpass", 4)] * filter_count
    assert all("User-Agent" in call.kwargs["headers"] for call in async_client.call_args_list)
    assert all("infotech.com.pk" in call.kwargs["headers"]["User-Agent"] for call in async_client.call_args_list)
    record = first[0].raw_data["provenance"][0]
    assert "OpenStreetMap contributors" in record["license_note"]
    assert record["source_record_date"] == "2025-11-01T00:00:00Z"
    assert record["retrieved_at"] != record["source_record_date"]
    assert second[0].raw_data["provenance"][0]["retrieved_at"] == record["retrieved_at"]


def test_wikidata_is_batched_rate_limited_cached_and_cc0_attributed():
    cache = MemoryCache()
    limiter = AsyncMock()
    source = WikidataCandidateSource(cache=cache, rate_limiter=limiter)
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(
        return_value=_response(
            {
                "results": {
                    "bindings": [
                        {
                            "company": {"value": "https://www.wikidata.org/entity/Q123"},
                            "companyLabel": {"value": "Example Foods"},
                            "website": {"value": "https://examplefoods.pk/"},
                            "countryLabel": {"value": "Pakistan"},
                            "industryLabel": {"value": "Food industry"},
                            "sourceRecordDate": {"value": "2025-10-01T00:00:00Z"},
                        }
                    ]
                }
            }
        )
    )

    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client) as async_client:
        first = asyncio.run(source.discover({"country": "Pakistan", "limit": 10}))
        second = asyncio.run(source.discover({"country": "Pakistan", "limit": 10}))

    assert len(first) == len(second) == 1
    assert first[0].website == "https://examplefoods.pk/"
    assert first[0].country == "Pakistan"
    assert first[0].industry == "Food industry"
    assert first[0].city is None
    assert first[0].source_url == "https://www.wikidata.org/entity/Q123"
    assert async_client.call_count == 1
    sparql = client.get.await_args.kwargs["params"]["query"]
    assert "wdt:P856" in sparql and "wdt:P17" in sparql and "wdt:P452" in sparql
    limiter.acquire.assert_awaited_once_with("wikidata", 10)
    record = first[0].raw_data["provenance"][0]
    assert record["status"] == "OK"
    assert "CC0" in record["license_note"]
    assert record["source_record_date"] == "2025-10-01T00:00:00Z"
    assert record["retrieved_at"] != record["source_record_date"]


def test_wikidata_industry_filter_is_opt_in_and_cache_scoped():
    cache = MemoryCache()
    limiter = AsyncMock()
    source = WikidataCandidateSource(cache=cache, rate_limiter=limiter)
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=_response({"results": {"bindings": []}}))

    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client):
        asyncio.run(source.discover({"country": "Pakistan", "limit": 10, "industries": ["Food", "Beverages"]}))
        asyncio.run(source.discover({"country": "Pakistan", "limit": 10, "industries": ["Textile"]}))

    assert client.get.await_count == 2
    first_query = client.get.await_args_list[0].kwargs["params"]["query"]
    second_query = client.get.await_args_list[1].kwargs["params"]["query"]
    assert 'CONTAINS(LCASE(STR(?industryLabel)), "beverages")' in first_query
    assert 'CONTAINS(LCASE(STR(?industryLabel)), "food")' in first_query
    assert 'CONTAINS(LCASE(STR(?industryLabel)), "textile")' in second_query
    assert 'CONTAINS(LCASE(STR(?industryLabel)), "food")' not in second_query


def test_wikidata_without_industry_terms_keeps_optional_industry_query():
    cache = MemoryCache()
    limiter = AsyncMock()
    source = WikidataCandidateSource(cache=cache, rate_limiter=limiter)
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=_response({"results": {"bindings": []}}))

    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client):
        asyncio.run(source.discover({"country": "Pakistan", "limit": 10}))

    query = client.get.await_args.kwargs["params"]["query"]
    assert "OPTIONAL" in query
    assert "CONTAINS(LCASE(STR(?industryLabel))" not in query


def test_wikidata_splits_campaign_industry_string_and_uses_confirmed_icp_fallback():
    cache = MemoryCache()
    limiter = AsyncMock()
    source = WikidataCandidateSource(cache=cache, rate_limiter=limiter)
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=_response({"results": {"bindings": []}}))

    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client):
        asyncio.run(source.discover({
            "country": "Pakistan",
            "limit": 10,
            "industry": "FMCG, Food & Beverage",
        }))
        asyncio.run(source.discover({
            "country": "Pakistan",
            "limit": 10,
            "icp_policy": {"industries": ["Consumer Goods"]},
        }))

    first_query = client.get.await_args_list[0].kwargs["params"]["query"]
    second_query = client.get.await_args_list[1].kwargs["params"]["query"]
    assert 'CONTAINS(LCASE(STR(?industryLabel)), "fmcg")' in first_query
    assert 'CONTAINS(LCASE(STR(?industryLabel)), "food & beverage")' in first_query
    assert 'CONTAINS(LCASE(STR(?industryLabel)), "consumer goods")' in second_query


def test_wikidata_can_be_enabled_in_waterfall_without_changing_other_modes():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    candidate = RawCompany(name="Example Foods", source_url="https://www.wikidata.org/entity/Q123")
    waterfall.layer_l.discover = AsyncMock(return_value=[candidate])
    waterfall.layer_a.discover = AsyncMock(return_value=[])

    rows = asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            {"enable_wikidata": True, "country": "Pakistan", "limit": 5},
        )
    )

    assert rows == [candidate]
    waterfall.layer_l.discover.assert_awaited_once()


def test_wikidata_429_is_visible_as_rate_limited_and_not_cached():
    cache = MemoryCache()
    limiter = AsyncMock()
    source = WikidataCandidateSource(cache=cache, rate_limiter=limiter)
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    request = httpx.Request("GET", "https://query.wikidata.org/sparql")
    response = httpx.Response(429, request=request, headers={"Retry-After": "60"})
    mock_response = MagicMock()
    mock_response.raise_for_status.side_effect = httpx.HTTPStatusError(
        "rate limited", request=request, response=response
    )
    client.get = AsyncMock(return_value=mock_response)
    params = {"country": "Pakistan", "limit": 10}

    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client):
        try:
            asyncio.run(source.discover(params))
        except httpx.HTTPStatusError:
            pass
        else:
            raise AssertionError("Wikidata 429 must remain visible to the caller")

    limiter.acquire.assert_awaited_once_with("wikidata", 10)
    assert params["_source_provenance"][0]["status"] == "RATE_LIMITED"
    assert params["_source_provenance"][0]["error"].startswith("HTTPStatusError:")
    assert cache.values == {}


def test_secp_remains_indicator_only_without_network_or_cache_claims():
    cache = MagicMock()
    limiter = AsyncMock()
    source = SECPRegistrySource(cache=cache, rate_limiter=limiter)
    company = EnrichedCompany(name="Example Foods", source_url="https://examplefoods.pk")

    query = {}
    assert asyncio.run(source.discover(query)) == []
    enriched, signals = asyncio.run(source.enrich(company))

    assert enriched is company
    assert signals == []
    limiter.acquire.assert_not_awaited()
    cache.get.assert_not_called()
    record = company.raw_data["provenance"][0]
    assert record["status"] == "INDICATOR_ONLY"
    assert record["source_record_date"] is None
    assert "indicator-only" in record["license_note"]
    assert query["_source_provenance"][0]["status"] == "INDICATOR_ONLY"


def test_fbr_is_cached_rate_limited_atl_import_with_explicit_file_date():
    from io import BytesIO

    import openpyxl

    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.append(["NTN", "Business Name", "ATL Status", "STRN"])
    sheet.append(["1234567-8", "Example Foods", "ACTIVE", "9876543210123"])
    buffer = BytesIO()
    workbook.save(buffer)
    cache = MemoryCache()
    limiter = AsyncMock()
    source = FBRRegistrySource(cache=cache, rate_limiter=limiter)
    params = {"fbr_xlsx_bytes": buffer.getvalue(), "fbr_file_date": "2025-12-01", "limit": 10}

    first = asyncio.run(source.discover(params))
    second = asyncio.run(source.discover(params))

    assert len(first) == len(second) == 1
    limiter.acquire.assert_awaited_once_with("fbr", 20)
    record = first[0].raw_data["provenance"][0]
    assert first[0].raw_data["source_mode"] == "ATL_IMPORT"
    assert record["status"] == "ATL_IMPORT"
    assert record["source_record_date"] == "2025-12-01"
    assert record["retrieved_at"] != record["source_record_date"]
    assert "reuse terms" in record["license_note"]


def test_wikidata_accepts_http_entity_iri_and_normalizes_source_url():
    source = WikidataCandidateSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(
        return_value=_response(
            {
                "results": {
                    "bindings": [
                        {
                            "company": {"value": "http://www.wikidata.org/entity/Q456"},
                            "companyLabel": {"value": "Example Foods"},
                            "website": {"value": "https://examplefoods.pk/"},
                            "countryLabel": {"value": "Pakistan"},
                        }
                    ]
                }
            }
        )
    )

    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client):
        rows = asyncio.run(source.discover({"country": "Pakistan", "limit": 10}))

    assert len(rows) == 1
    assert rows[0].source_url == "https://www.wikidata.org/entity/Q456"


def test_chamber_cache_isolated_by_org_urls_and_limit():
    cache = MemoryCache()
    source = ChambersDirectorySource(cache=cache, rate_limiter=AsyncMock())
    page_one = ScrapedPage(
        url="https://one.example/members",
        final_url="https://one.example/members",
        outcome=OK,
        list_candidates=[{"name": "One Foods"}, {"name": "Two Foods"}],
    )
    page_two = ScrapedPage(
        url="https://two.example/members",
        final_url="https://two.example/members",
        outcome=OK,
        list_candidates=[{"name": "Three Foods"}],
    )
    scrape = AsyncMock(side_effect=[page_one, page_one, page_one, page_two])
    params = {"chamber_urls": ["https://one.example/members"], "limit": 1}

    with patch("sources.layer_c_chambers.scrape_url", scrape):
        with run_scope("org-a"):
            first = asyncio.run(source.discover(dict(params)))
            larger_limit = asyncio.run(source.discover({**params, "limit": 2}))
        with run_scope("org-b"):
            other_org = asyncio.run(source.discover(dict(params)))
            other_url = asyncio.run(
                source.discover({"chamber_urls": ["https://two.example/members"], "limit": 1})
            )

    assert [row.name for row in first] == ["One Foods"]
    assert [row.name for row in larger_limit] == ["One Foods", "Two Foods"]
    assert [row.name for row in other_org] == ["One Foods"]
    assert [row.name for row in other_url] == ["Three Foods"]
    assert scrape.await_count == 4


def test_chamber_empty_urls_return_not_configured_without_cache_lookup():
    cache = MagicMock()
    source = ChambersDirectorySource(cache=cache, rate_limiter=AsyncMock())
    params = {"chamber_urls": [], "city": "Karachi", "industry": "FMCG", "limit": 5}

    assert asyncio.run(source.discover(params)) == []

    cache.get.assert_not_called()
    assert params["_source_provenance"][0]["status"] == "NOT_CONFIGURED"


def test_fbr_cache_isolated_by_org_and_limit():
    from io import BytesIO

    import openpyxl

    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.append(["NTN", "Business Name"])
    sheet.append(["1234567-8", "One Foods"])
    sheet.append(["2345678-9", "Two Foods"])
    buffer = BytesIO()
    workbook.save(buffer)

    cache = MemoryCache()
    limiter = AsyncMock()
    source = FBRRegistrySource(cache=cache, rate_limiter=limiter)
    params = {"fbr_xlsx_bytes": buffer.getvalue(), "fbr_file_date": "2025-12-01", "limit": 1}
    with run_scope("org-a"):
        one_row = asyncio.run(source.discover(dict(params)))
        two_rows = asyncio.run(source.discover({**params, "limit": 2}))
    with run_scope("org-b"):
        other_org = asyncio.run(source.discover({**params, "limit": 2}))

    assert [row.name for row in one_row] == ["One Foods"]
    assert [row.name for row in two_rows] == ["One Foods", "Two Foods"]
    assert [row.name for row in other_org] == ["One Foods", "Two Foods"]
    assert limiter.acquire.await_count == 3

