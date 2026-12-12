"""Offline checks that public free-source HTTP ignores a dead env proxy."""

import asyncio
from unittest.mock import AsyncMock, patch

import httpx

from sources.layer_j_osm import OSMOverpassSource
from sources.layer_l_wikidata import WikidataCandidateSource
from tools import scraper


class _Cache:
    def get(self, *_args):
        return None

    def set(self, *_args, **_kwargs):
        return None


def test_scraper_public_transport_is_direct():
    client = scraper._http_client(1.0)
    try:
        assert client._trust_env is False
    finally:
        asyncio.run(client.aclose())


def test_wikidata_transport_disables_environment_proxy():
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=httpx.Response(
        200,
        json={"results": {"bindings": []}},
        request=httpx.Request("GET", "https://query.wikidata.org/sparql"),
    ))
    limiter = AsyncMock()
    source = WikidataCandidateSource(cache=_Cache(), rate_limiter=limiter)

    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client) as factory:
        asyncio.run(source.discover({"country": "Pakistan", "limit": 1}))

    assert factory.call_args.kwargs["trust_env"] is False


def test_osm_transport_disables_environment_proxy():
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=httpx.Response(
        200,
        json=[{"boundingbox": ["24", "25", "66", "67"]}],
        request=httpx.Request("GET", "https://nominatim.openstreetmap.org/search"),
    ))
    client.post = AsyncMock(return_value=httpx.Response(
        200,
        json={"elements": []},
        request=httpx.Request("POST", "https://overpass-api.de/api/interpreter"),
    ))
    limiter = AsyncMock()
    source = OSMOverpassSource(cache=_Cache(), rate_limiter=limiter)

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client) as factory:
        asyncio.run(source.discover({"city": "Karachi", "country": "Pakistan", "industry": "food", "limit": 1}))

    assert all(call.kwargs["trust_env"] is False for call in factory.call_args_list)
