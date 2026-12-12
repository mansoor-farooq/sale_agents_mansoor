import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

from sources.layer_l_wikidata import WikidataCandidateSource, _normalize_industry_terms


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


def test_owner_confirmed_fmcg_shorthand_expands_only_to_approved_terms():
    terms = _normalize_industry_terms("FMCG")

    assert terms == (
        "beverages",
        "biscuits",
        "confectionery",
        "consumer goods",
        "fmcg",
        "food",
        "spices",
        "tea",
    )


def test_fmcg_expansion_is_used_in_wikidata_query_without_live_provider():
    source = WikidataCandidateSource(cache=MemoryCache(), rate_limiter=AsyncMock())
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=_response({"results": {"bindings": []}}))

    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client):
        asyncio.run(source.discover({"country": "Pakistan", "industry": "FMCG", "limit": 5}))

    query = client.get.await_args.kwargs["params"]["query"]
    for term in ("tea", "spices", "beverages", "food", "biscuits", "confectionery", "consumer goods", "fmcg"):
        assert f'CONTAINS(LCASE(STR(?industryLabel)), "{term}")' in query
