from __future__ import annotations

import asyncio
from typing import Any

from agents.a1_discovery import DiscoveryAgent
from models.enums import JobStatus


class FakeWaterfall:
    def __init__(self, *, errors: list[dict[str, Any]], provenance: list[dict[str, Any]]) -> None:
        self.errors = errors
        self.provenance = provenance

    async def discover_companies(self, *, mode: Any, query_params: dict[str, Any], source_configs: Any):
        query_params["_source_errors"] = list(self.errors)
        query_params["_source_provenance"] = list(self.provenance)
        return []


def _run(errors: list[dict[str, Any]], provenance: list[dict[str, Any]]) -> dict[str, Any]:
    agent = DiscoveryAgent(waterfall=FakeWaterfall(errors=errors, provenance=provenance))
    return asyncio.run(agent._aexecute({
        "org_id": "qa-org",
        "mode": "INDUSTRY_DISCOVERY",
        "config": {"salesOnly": True, "maxCompanies": 1},
        "source_configs": [],
    }))


def test_partial_source_outage_with_valid_empty_response_does_not_fail_whole_run():
    result = _run(
        errors=[{"source": "LAYER_J_OSM", "status": 502, "error": "upstream unavailable"}],
        provenance=[{"source": "LAYER_L_WIKIDATA", "status": "EMPTY"}],
    )

    assert result["should_fail"] is False
    assert result["status"] == JobStatus.RUNNING.value
    assert result["errors"][0]["source"] == "LAYER_J_OSM"
    assert result["stage_results"]["discovery"]["answered_sources"] == ["LAYER_L_WIKIDATA"]


def test_total_discovery_source_outage_still_fails_for_review():
    result = _run(
        errors=[{"source": "LAYER_J_OSM", "status": 502, "error": "upstream unavailable"}],
        provenance=[{"source": "LAYER_J_OSM", "status": "ERROR"}],
    )

    assert result["should_fail"] is True
    assert result["status"] == JobStatus.FAILED_REVIEW_REQUIRED.value
    assert result["stage_results"]["discovery"]["answered_sources"] == []


def test_source_that_answered_via_fallback_endpoint_is_not_a_run_error():
    result = _run(
        errors=[{"source": "LAYER_J_OSM", "status": 502, "error": "primary down", "endpoint": "primary"}],
        provenance=[
            {"source": "LAYER_J_OSM", "status": "ERROR"},
            {"source": "LAYER_J_OSM", "status": "OK"},
        ],
    )

    assert result["errors"] == []
    assert result["should_fail"] is False
    assert result["stage_results"]["discovery"]["source_errors"][0]["endpoint"] == "primary"


def test_off_city_candidate_is_rejected_with_geography_reason_and_unknown_is_marked():
    from models.company import RawCompany

    class Water:
        async def discover_companies(self, *, mode, query_params, source_configs):
            return [
                RawCompany(name="Lahore Foods Pvt Ltd", city="Lahore", source_url="https://osm.example/1",
                           website="https://lahorefoods.example", primary_source="LAYER_J_OSM"),
                RawCompany(name="Hyderabad Foods Pvt Ltd", city="Hyderabad", source_url="https://osm.example/2",
                           website="https://hydfoods.example", primary_source="LAYER_J_OSM"),
            ]

    agent = DiscoveryAgent(waterfall=Water())
    result = asyncio.run(agent._aexecute({
        "org_id": "qa-org",
        "mode": "INDUSTRY_DISCOVERY",
        "config": {"salesOnly": False, "maxCompanies": 5, "cities": ["Hyderabad"]},
        "source_configs": [],
    }))

    names = [c["name"] for c in result["raw_companies"]]
    assert names == ["Hyderabad Foods Pvt Ltd"]
    reasons = [r["reason"] for r in result["stage_results"]["discovery"]["rejected_candidates"]]
    assert any(r.startswith("geography_mismatch") for r in reasons)
    assert result["raw_companies"][0]["raw_data"]["geography_check"]["status"] == "match"


def test_source_that_returned_candidates_counts_as_answered_so_failover_errors_are_not_run_errors():
    from models.company import RawCompany

    class Water:
        async def discover_companies(self, *, mode, query_params, source_configs):
            query_params["_source_errors"] = [{"source": "LAYER_J_OSM", "status": 502, "error": "primary 502", "endpoint": "p"}]
            query_params["_source_provenance"] = [{"source": "LAYER_J_OSM", "status": "ERROR"}]
            return [RawCompany(name="Karachi Foods Pvt Ltd", city="Karachi", source_url="https://osm.example/1",
                               website="https://karachifoods.example", primary_source="LAYER_J_OSM")]

    agent = DiscoveryAgent(waterfall=Water())
    result = asyncio.run(agent._aexecute({
        "org_id": "qa-org", "mode": "INDUSTRY_DISCOVERY",
        "config": {"salesOnly": False, "maxCompanies": 5, "cities": ["Karachi"]}, "source_configs": [],
    }))

    assert [c["name"] for c in result["raw_companies"]] == ["Karachi Foods Pvt Ltd"]
    assert result["errors"] == [] and result["should_fail"] is False
    assert result["stage_results"]["discovery"]["source_errors"][0]["endpoint"] == "p"
