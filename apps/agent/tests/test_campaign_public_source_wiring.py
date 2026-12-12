from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

from models.enums import DiscoveryMode
from sources.waterfall import SourceWaterfall
from tools.rate_limiter import RateLimiter
from tools.source_guard import unavailable_source_registry


class MemoryCache:
    def get(self, *_args, **_kwargs):
        return None

    def set(self, *_args, **_kwargs):
        return None


def _source_row(code: str, **overrides):
    return {
        "code": code,
        "isActive": True,
        "killSwitch": False,
        "permissionStatus": "APPROVED",
        "healthStatus": "HEALTHY",
        **overrides,
    }


def test_campaign_opt_in_runs_only_the_selected_registered_public_sources():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    waterfall.layer_a.discover = AsyncMock(return_value=[])
    waterfall.layer_j.discover = AsyncMock(return_value=[])
    waterfall.layer_l.discover = AsyncMock(return_value=[])
    configs = [
        _source_row("LAYER_A_INTERNAL"),
        _source_row("LAYER_J_OSM"),
        _source_row("LAYER_L_WIKIDATA"),
    ]

    asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            {"enableOsm": True, "enableWikidata": False, "country": "Pakistan", "limit": 5},
            source_configs=configs,
        )
    )

    waterfall.layer_j.discover.assert_awaited_once()
    waterfall.layer_l.discover.assert_not_awaited()
    waterfall.layer_a.discover.assert_awaited_once()


def test_explicit_false_campaign_flags_override_tenant_source_activation():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    waterfall.layer_a.discover = AsyncMock(return_value=[])
    waterfall.layer_j.discover = AsyncMock(return_value=[])
    waterfall.layer_l.discover = AsyncMock(return_value=[])

    asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            {"enableOsm": False, "enableWikidata": False, "country": "Pakistan", "limit": 5},
            source_configs=[_source_row("LAYER_J_OSM"), _source_row("LAYER_L_WIKIDATA")],
        )
    )

    waterfall.layer_j.discover.assert_not_awaited()
    waterfall.layer_l.discover.assert_not_awaited()


def test_non_boolean_campaign_flags_do_not_opt_in_even_when_tenant_sources_are_enabled():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    waterfall.layer_a.discover = AsyncMock(return_value=[])
    waterfall.layer_j.discover = AsyncMock(return_value=[])
    waterfall.layer_l.discover = AsyncMock(return_value=[])

    asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            {"enableOsm": "true", "enableWikidata": 1, "country": "Pakistan", "limit": 5},
            source_configs=[_source_row("LAYER_J_OSM"), _source_row("LAYER_L_WIKIDATA")],
        )
    )

    waterfall.layer_j.discover.assert_not_awaited()
    waterfall.layer_l.discover.assert_not_awaited()


def test_selected_but_disabled_tenant_source_is_blocked_without_a_fetch():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    waterfall.layer_a.discover = AsyncMock(return_value=[])
    waterfall.layer_j.discover = AsyncMock(return_value=[])
    params = {"enableOsm": True, "country": "Pakistan", "limit": 5}

    asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            params,
            source_configs=[
                _source_row("LAYER_A_INTERNAL"),
                _source_row("LAYER_J_OSM", isActive=False),
            ],
        )
    )

    waterfall.layer_a.discover.assert_awaited_once()
    waterfall.layer_j.discover.assert_not_awaited()


def test_legacy_campaign_without_optional_flags_respects_enabled_tenant_sources():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    waterfall.layer_a.discover = AsyncMock(return_value=[])
    waterfall.layer_j.discover = AsyncMock(return_value=[])
    waterfall.layer_l.discover = AsyncMock(return_value=[])

    asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            {"country": "Pakistan", "limit": 5},
            source_configs=[_source_row("LAYER_J_OSM"), _source_row("LAYER_L_WIKIDATA")],
        )
    )

    waterfall.layer_j.discover.assert_awaited_once()
    waterfall.layer_l.discover.assert_awaited_once()


def test_unavailable_tenant_registry_blocks_explicit_osm_and_wikidata_opt_ins():
    waterfall = SourceWaterfall(cache=MemoryCache(), rate_limiter=RateLimiter())
    waterfall.layer_a.discover = AsyncMock(return_value=[])
    waterfall.layer_j.discover = AsyncMock(return_value=[])
    waterfall.layer_l.discover = AsyncMock(return_value=[])
    params = {
        "enableOsm": True,
        "enableWikidata": True,
        "country": "Pakistan",
        "limit": 5,
    }

    unavailable_registry = unavailable_source_registry()
    unavailable_codes = {item["code"] for item in unavailable_registry}
    assert {"LAYER_J_OSM", "LAYER_L_WIKIDATA"}.issubset(unavailable_codes)

    asyncio.run(
        waterfall.discover_companies(
            DiscoveryMode.CROSS_SELL,
            params,
            source_configs=unavailable_registry,
        )
    )

    waterfall.layer_a.discover.assert_not_awaited()
    waterfall.layer_j.discover.assert_not_awaited()
    waterfall.layer_l.discover.assert_not_awaited()
    assert {item["source"] for item in params["_source_errors"]} == {
        "LAYER_A_INTERNAL",
        "LAYER_J_OSM",
        "LAYER_L_WIKIDATA",
    }
