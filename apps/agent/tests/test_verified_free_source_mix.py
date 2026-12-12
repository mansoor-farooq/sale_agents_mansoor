from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

from models.company import RawCompany
from models.enums import DiscoveryMode
from sources.waterfall import SourceWaterfall
from tools.rate_limiter import RateLimiter


class MemoryCache:
    def get(self, *_args, **_kwargs):
        return None

    def set(self, *_args, **_kwargs):
        return None


def _source_row(code: str) -> dict[str, object]:
    return {
        "code": code,
        "isActive": True,
        "killSwitch": False,
        "permissionStatus": "APPROVED",
        "healthStatus": "HEALTHY",
    }


def _company(name: str, source: str, *, website: str | None = None) -> RawCompany:
    return RawCompany(
        name=name,
        normalized_name=name.casefold().replace(" ", "-"),
        website=website,
        domain=website.split("//", 1)[1].strip("/") if website else None,
        primary_source=source,
        source_url=f"https://{source.casefold()}.test/{name.casefold().replace(' ', '-')}",
        source_reliability=0.84 if source == "LAYER_J_OSM" else 0.72,
    )


def test_verified_free_campaign_runs_osm_and_wikidata_and_prioritizes_official_sites():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    osm_rows = [_company(f"Map Food {index}", "LAYER_J_OSM") for index in range(3)]
    wikidata_rows = [
        _company("Structured Foods", "LAYER_L_WIKIDATA", website="https://structured-foods.example"),
    ]
    waterfall.layer_j.discover = AsyncMock(return_value=osm_rows)
    waterfall.layer_l.discover = AsyncMock(return_value=wikidata_rows)

    result = asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            {
                "enableOsm": True,
                "enableWikidata": True,
                "verified_only": True,
                "country": "Pakistan",
                "limit": 2,
            },
            source_configs=[_source_row("LAYER_J_OSM"), _source_row("LAYER_L_WIKIDATA")],
        )
    )

    waterfall.layer_j.discover.assert_awaited_once()
    waterfall.layer_l.discover.assert_awaited_once()
    assert len(result) == 2
    assert result[0].primary_source == "LAYER_L_WIKIDATA"
    assert result[0].website == "https://structured-foods.example"


def test_legacy_discovery_keeps_limit_short_circuit_behavior():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    waterfall.layer_j.discover = AsyncMock(
        return_value=[_company("Legacy One", "LAYER_J_OSM"), _company("Legacy Two", "LAYER_J_OSM")]
    )
    waterfall.layer_l.discover = AsyncMock(return_value=[_company("Should Not Run", "LAYER_L_WIKIDATA")])

    result = asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            {"enableOsm": True, "enableWikidata": True, "country": "Pakistan", "limit": 1},
            source_configs=[_source_row("LAYER_J_OSM"), _source_row("LAYER_L_WIKIDATA")],
        )
    )

    assert len(result) == 1
    waterfall.layer_l.discover.assert_not_awaited()
