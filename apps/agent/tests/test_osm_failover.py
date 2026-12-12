from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from sources.layer_j_osm import OSMOverpassSource, OVERPASS_API_URLS, OVERPASS_ASIA_URL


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


def test_first_overpass_endpoint_failure_fails_over_with_visible_error_and_provenance():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = _client(httpx.ReadTimeout("primary timed out"), _response({"elements": []}))
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        rows = asyncio.run(source.discover(params))

    assert rows == []
    assert client.post.await_count == 2
    assert [call.args[0] for call in client.post.await_args_list] == list(OVERPASS_API_URLS)
    assert params["_source_errors"][0]["endpoint"] == OVERPASS_API_URLS[0]
    assert params["_source_errors"][0]["error"].startswith("ReadTimeout:")
    provenance = params["_source_provenance"]
    assert provenance[0]["source_url"] == OVERPASS_API_URLS[0]
    assert provenance[0]["status"] == "ERROR"


def test_all_overpass_endpoint_failures_remain_visible_and_raise():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = _client(httpx.ReadTimeout("primary timed out"), httpx.ConnectError("fallback unavailable"))
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        with pytest.raises(httpx.ConnectError):
            asyncio.run(source.discover(params))

    assert client.post.await_count == len(OVERPASS_API_URLS)
    assert [item["endpoint"] for item in params["_source_errors"][:2]] == list(OVERPASS_API_URLS)
    assert all(item["status"] == 0 for item in params["_source_errors"][:2])


def test_non_json_overpass_response_is_treated_as_failure_before_fallback():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    malformed = httpx.Response(200, text="upstream maintenance", request=httpx.Request("POST", OVERPASS_API_URLS[0]))
    client = _client(malformed, _response({"elements": []}))
    params = {"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 5}

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        assert asyncio.run(source.discover(params)) == []

    assert client.post.await_count == 2
    assert params["_source_errors"][0]["endpoint"] == OVERPASS_API_URLS[0]
    assert params["_source_errors"][0]["error"].startswith("JSONDecodeError:")


def test_org_scoped_campaign_uses_asia_failover_after_legacy_endpoints_fail():
    source = OSMOverpassSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = _client(
        httpx.ReadTimeout("primary timed out"),
        httpx.ConnectError("private endpoint unavailable"),
        _response({
            "elements": [{
                "type": "node",
                "id": 77,
                "timestamp": "2026-12-11T00:00:00Z",
                "tags": {"name": "Karachi Foods", "addr:city": "Karachi"},
            }],
        }),
    )
    params = {
        "org_id": "tenant-osm",
        "city": "Karachi",
        "country": "Pakistan",
        "industry": "food",
        "limit": 5,
    }

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        rows = asyncio.run(source.discover(params))

    assert len(rows) == 1
    assert rows[0].name == "Karachi Foods"
    assert rows[0].city == "Karachi"
    assert client.post.await_count == 3
    assert [call.args[0] for call in client.post.await_args_list] == [*OVERPASS_API_URLS, OVERPASS_ASIA_URL]
    assert [item["endpoint"] for item in params["_source_errors"][:2]] == list(OVERPASS_API_URLS)
    assert params["_source_provenance"][0]["source_url"] == OVERPASS_API_URLS[0]
    assert params["_source_provenance"][1]["source_url"] == OVERPASS_API_URLS[1]
    assert len(params["_source_provenance"]) == 2
    assert rows[0].raw_data["provenance"][0]["source_url"].startswith("https://www.openstreetmap.org/")
