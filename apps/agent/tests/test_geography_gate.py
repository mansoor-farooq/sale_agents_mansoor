from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, patch

import httpx

from sources.layer_l_wikidata import WikidataCandidateSource, _build_query
from tools.geography import MATCH, MISMATCH, UNKNOWN, evaluate_geography, target_geography


def _t(**kw):
    return target_geography(kw)


def test_city_field_outside_target_is_mismatch():
    status, _ = evaluate_geography(_t(cities=["Hyderabad"]), city="Lahore")
    assert status == MISMATCH


def test_target_city_in_address_matches():
    assert evaluate_geography(_t(cities=["Karachi"]), address_texts=["SITE Area, Karachi"])[0] == MATCH


def test_other_known_city_in_hq_label_is_mismatch():
    assert evaluate_geography(_t(cities=["Hyderabad"]), address_texts=["Lahore"])[0] == MISMATCH


def test_no_location_evidence_is_unknown_not_invented():
    assert evaluate_geography(_t(cities=["Karachi"]))[0] == UNKNOWN


def test_province_mismatch_and_no_constraint():
    assert evaluate_geography(_t(provinces=["Sindh"]), province="Punjab")[0] == MISMATCH
    assert evaluate_geography(_t())[0] == MATCH


def test_query_requests_headquarters_labels():
    q = _build_query("Pakistan", 5, ("food",))
    assert "wdt:P159" in q and "?hqLabel" in q


class _Cache:
    def get(self, *_):
        return None

    def set(self, *_a, **_k):
        pass


def _binding(qid, name, site, hq=None):
    row = {
        "company": {"value": f"http://www.wikidata.org/entity/{qid}"},
        "companyLabel": {"value": name},
        "website": {"value": site},
        "countryLabel": {"value": "Pakistan"},
        "industryLabel": {"value": "food industry"},
    }
    if hq:
        row["hqLabel"] = {"value": hq}
    return row


def test_wikidata_drops_off_city_company_and_keeps_unknown_hq():
    payload = {"results": {"bindings": [
        _binding("Q1", "Lahore Foods", "https://lahorefoods.example", "Lahore"),
        _binding("Q2", "Unplaced Foods", "https://unplaced.example"),
        _binding("Q3", "Hyd Foods", "https://hydfoods.example", "Hyderabad"),
    ]}}
    resp = httpx.Response(200, json=payload, request=httpx.Request("GET", "https://query.wikidata.org/sparql"))
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=resp)
    params = {"country": "Pakistan", "cities": ["Hyderabad"], "industry": "food", "limit": 10}
    source = WikidataCandidateSource(cache=_Cache(), rate_limiter=AsyncMock())
    with patch("sources.layer_l_wikidata.httpx.AsyncClient", return_value=client):
        rows = asyncio.run(source.discover(params))
    assert sorted(r.name for r in rows) == ["Hyd Foods", "Unplaced Foods"]
    assert any("geography_mismatch" in r["reason"] for r in params["_rejected_candidates"])


def test_urdu_script_city_matches_and_unreadable_script_is_unknown_not_mismatch():
    assert evaluate_geography(_t(cities=["Karachi"]), city="کراچی")[0] == MATCH
    assert evaluate_geography(_t(cities=["Karachi"]), city="شہر")[0] == UNKNOWN
    assert evaluate_geography(_t(cities=["Hyderabad"]), city="لاہور")[0] == MISMATCH
