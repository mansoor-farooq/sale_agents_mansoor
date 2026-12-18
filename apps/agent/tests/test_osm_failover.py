from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from sources.layer_j_osm import OSMOverpassSource, OVERPASS_API_URLS, OVERPASS_ASIA_URL, _osm_filters_for_industry


class MemoryCache:
    def __init__(self) -> None:
        self._items: dict[tuple[str, str], object] = {}

    def get(self, namespace: str, key: str):
        return self._items.get((namespace, key))

    def set(self, namespace: str, key: str, value: object, ttl_seconds: int):
        self._items[(namespace, key)] = value


def _response(payload: object, status_code: int = 200) -> httpx.Response:
    return httpx.Response(status_code, json=payload, request=httpx.Request("GET", "https://overpass.test"))


def _client(*post_results: object) -> AsyncMock:
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=_response([{"boundingbox": ["24", "25", "66", "67"]}]))
    client.post = AsyncMock(side_effect=list(post_results))
    return client


def _routed_client(behaviour: dict[str, object]) -> AsyncMock:
    """post() answers per endpoint URL (exception instance or Response), for every filter query."""
    client = _client()

    async def post(url, data=None, **_kw):
        result = behaviour[url]
        if isinstance(result, Exception):
            raise result
        return result

    client.post = AsyncMock(side_effect=post)
    return client


FOOD_FILTERS = len(_osm_filters_for_industry("food"))


def test_first_overpass_endpoint_failure_fails_over_with_visible_error_and_provenance():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = _routed_client({
        OVERPASS_API_URLS[0]: httpx.ReadTimeout("primary timed out"),
        OVERPASS_ASIA_URL: _response({"elements": []}),
    })
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        rows = asyncio.run(source.discover(params))

    assert rows == []
    urls = [call.args[0] for call in client.post.await_args_list]
    # Primary is tried once; afterwards it is cooled down and the healthy mirror answers.
    assert urls[:2] == list(OVERPASS_API_URLS[:2])
    assert urls.count(OVERPASS_API_URLS[0]) == 1
    assert params["_source_errors"][0]["endpoint"] == OVERPASS_API_URLS[0]
    assert params["_source_errors"][0]["error"].startswith("ReadTimeout:")
    provenance = params["_source_provenance"]
    assert provenance[0]["source_url"] == OVERPASS_API_URLS[0]
    assert provenance[0]["status"] == "ERROR"


def test_all_overpass_endpoint_failures_remain_visible_and_raise():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = _routed_client({
        OVERPASS_API_URLS[0]: httpx.ReadTimeout("primary timed out"),
        **{u: httpx.ConnectError("fallback unavailable") for u in OVERPASS_API_URLS[1:]},
    })
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        with pytest.raises(httpx.ConnectError):
            asyncio.run(source.discover(params))

    assert client.post.await_count == len(OVERPASS_API_URLS)
    assert [item["endpoint"] for item in params["_source_errors"]] == list(OVERPASS_API_URLS)
    assert all(item["status"] == 0 for item in params["_source_errors"])


def test_non_json_overpass_response_is_treated_as_failure_before_fallback():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    malformed = httpx.Response(200, text="upstream maintenance", request=httpx.Request("POST", OVERPASS_API_URLS[0]))
    client = _routed_client({
        OVERPASS_API_URLS[0]: malformed,
        OVERPASS_ASIA_URL: _response({"elements": []}),
    })
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        assert asyncio.run(source.discover(params)) == []

    assert params["_source_errors"][0]["endpoint"] == OVERPASS_API_URLS[0]
    assert params["_source_errors"][0]["error"].startswith("JSONDecodeError:")


def test_overpass_runtime_error_remark_is_a_failure_not_an_empty_result():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    remark = {"elements": [], "remark": "runtime error: Query timed out in \"query\" at line 3"}
    client = _routed_client({
        OVERPASS_API_URLS[0]: _response(remark),
        OVERPASS_ASIA_URL: _response({"elements": [{"type": "node", "id": 9, "tags": {"name": "Karachi Foods", "addr:city": "Karachi"}}]}),
    })
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        rows = asyncio.run(source.discover(params))

    assert [r.name for r in rows] == ["Karachi Foods"]
    assert params["_source_errors"][0]["error"].startswith("OverpassRemarkError:")


def test_every_campaign_reaches_asia_endpoint_after_primary_fails():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = _routed_client({
        OVERPASS_API_URLS[0]: httpx.ReadTimeout("primary timed out"),
        OVERPASS_ASIA_URL: _response({
            "elements": [{
                "type": "node",
                "id": 77,
                "timestamp": "2026-12-11T00:00:00Z",
                "tags": {"name": "Karachi Foods", "addr:city": "Karachi"},
            }],
        }),
    })
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        rows = asyncio.run(source.discover(params))

    assert len(rows) == 1
    assert rows[0].name == "Karachi Foods"
    assert [call.args[0] for call in client.post.await_args_list][:2] == [OVERPASS_API_URLS[0], OVERPASS_ASIA_URL]
    assert [item["endpoint"] for item in params["_source_errors"]] == [OVERPASS_API_URLS[0]]
    assert rows[0].raw_data["provenance"][0]["source_url"].startswith("https://www.openstreetmap.org/")


def test_failed_endpoint_is_tried_last_on_next_discovery():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = _routed_client({
        OVERPASS_API_URLS[0]: httpx.ReadTimeout("primary down"),
        OVERPASS_ASIA_URL: _response({"elements": []}),
    })

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        asyncio.run(source.discover({"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}))
        before = client.post.await_count
        asyncio.run(source.discover({"city": "Lahore", "country": "Pakistan", "industry": "food", "limit": 5}))

    second_run = [call.args[0] for call in client.post.await_args_list][before:]
    assert second_run and set(second_run) == {OVERPASS_ASIA_URL}


def test_empty_answer_reports_the_endpoint_that_actually_answered():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = _routed_client({
        OVERPASS_API_URLS[0]: httpx.ReadTimeout("primary down"),
        OVERPASS_ASIA_URL: _response({"elements": []}),
    })
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        assert asyncio.run(source.discover(params)) == []

    empties = [p for p in params["_source_provenance"] if p["status"] == "EMPTY"]
    assert empties and empties[0]["source_url"] == OVERPASS_ASIA_URL


def test_infrastructure_and_service_trades_are_rejected_at_source_with_reason():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    elements = [
        {"type": "node", "id": 1, "tags": {"name": "Creek City Grid Station", "power": "substation"}},
        {"type": "node", "id": 2, "tags": {"name": "Hyderabad Railway Station", "railway": "station"}},
        {"type": "node", "id": 3, "tags": {"name": "Dua car AC Repair", "craft": "car_repair"}},
        {"type": "node", "id": 4, "tags": {"name": "Pioneer Foods (Pvt.) Ltd", "industrial": "food"}},
    ]
    client = _routed_client({u: _response({"elements": elements}) for u in OVERPASS_API_URLS})
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 10, "sales_only": False}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        rows = asyncio.run(source.discover(params))

    assert [r.name for r in rows] == ["Pioneer Foods (Pvt.) Ltd"]
    reasons = {r["name"]: r["reason"] for r in params["_rejected_candidates"]}
    assert reasons["Creek City Grid Station"] == "osm_non_company:power"
    assert reasons["Hyderabad Railway Station"] == "osm_non_company:railway"
    assert reasons["Dua car AC Repair"] == "osm_non_company:service_trade"
