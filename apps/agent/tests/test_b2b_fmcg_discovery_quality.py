import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

from sources.layer_j_osm import OSMOverpassSource
from tools.lead_quality import is_verified_sales_company_candidate
from tools.run_context import run_scope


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


def _candidate(*, source, website=None, tags=None, reliability=0.84):
    return {
        "name": "Example Foods",
        "website": website,
        "domain": None,
        "source_url": source,
        "primary_source": "LAYER_J_OSM" if "openstreetmap.org" in source else "LAYER_L_WIKIDATA",
        "source_reliability": reliability,
        "industry": "FMCG",
        "raw_data": {
            "osm_tags": tags or {},
            "target_criteria": {"industry": "FMCG"},
        },
    }


def test_verified_osm_rejects_b2c_craft_and_accepts_observed_industrial_tag():
    rejected, reason = is_verified_sales_company_candidate(
        _candidate(
            source="https://www.openstreetmap.org/node/1",
            tags={"name": "Sweet Shop", "craft": "confectionery"},
        )
    )
    assert rejected is False
    assert reason == "osm_record_is_not_observed_fmcg_b2b"

    accepted, reason = is_verified_sales_company_candidate(
        _candidate(
            source="https://www.openstreetmap.org/node/2",
            tags={"name": "Food Works", "industrial": "food"},
        )
    )
    assert accepted is True
    assert reason is None


def test_osm_node_is_provenance_not_an_official_company_domain():
    accepted, reason = is_verified_sales_company_candidate(
        _candidate(
            source="https://www.openstreetmap.org/node/3",
            tags={"name": "Wholesale Foods", "shop": "wholesale"},
        )
    )
    assert accepted is True
    assert reason is None
    assert _candidate(
        source="https://www.openstreetmap.org/node/3",
        tags={"name": "Wholesale Foods", "shop": "wholesale"},
    )["website"] is None


def test_wikidata_requires_explicit_website_but_preserves_observed_source_reliability():
    accepted, reason = is_verified_sales_company_candidate(
        {
            "name": "Example Foods",
            "website": "https://examplefoods.pk/",
            "domain": "examplefoods.pk",
            "source_url": "https://www.wikidata.org/entity/Q123",
            "primary_source": "LAYER_L_WIKIDATA",
            "source_reliability": 0.72,
        }
    )
    assert accepted is True
    assert reason is None

    accepted, reason = is_verified_sales_company_candidate(
        {
            "name": "No Website Foods",
            "website": None,
            "domain": None,
            "source_url": "https://www.wikidata.org/entity/Q124",
            "primary_source": "LAYER_L_WIKIDATA",
            "source_reliability": 0.72,
        }
    )
    assert accepted is False
    assert reason == "missing_explicit_wikidata_website"


def test_verified_osm_filters_b2c_before_limit_and_keeps_paid_ledger_empty():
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
                    {"type": "node", "id": 10, "tags": {"name": "Retail Sweets", "craft": "confectionery"}},
                    {"type": "node", "id": 11, "tags": {"name": "Karachi Food Works", "industrial": "food"}},
                ]
            }
        )
    )

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=client):
        with run_scope("org-quality-test") as ledger:
            rows = asyncio.run(
                source.discover(
                    {
                        "city": "Karachi",
                        "country": "Pakistan",
                        "industry": "FMCG",
                        "limit": 1,
                        "verified_only": True,
                    }
                )
            )

    assert [row.name for row in rows] == ["Karachi Food Works"]
    assert ledger["osm"]["answered"] == 1
    assert not any(name in ledger for name in ("serper", "tavily", "brave", "apollo", "hunter", "zerobounce", "gemini"))

