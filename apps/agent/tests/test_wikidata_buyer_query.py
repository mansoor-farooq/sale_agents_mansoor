"""Offline coverage for broad, buyer-focused Wikidata organization queries."""

from sources.layer_l_wikidata import _QUERY_VERSION, _build_query


def test_pakistan_query_keeps_legacy_company_shape_and_adds_company_types():
    query = _build_query("Pakistan", 25, ("food", "beverages"))

    # The direct business-enterprise clause remains for legacy consumers, while
    # explicit company/organization classes admit entities such as Shan.
    assert "wdt:P31 wd:Q4830453" in query
    assert "wdt:P31 wd:Q783794" in query
    assert "wdt:P31 wd:Q43229" in query
    assert "wdt:P856 ?website" in query


def test_fmcg_query_rejects_explicit_service_and_food_delivery_industries():
    query = _build_query("Pakistan", 25, ("food", "FMCG"))

    assert "food delivery" in query
    assert "restaurant" in query
    assert "!REGEX(LCASE(STR(?industryLabel))" in query
    assert query.rstrip().endswith("LIMIT 25")


def test_query_version_is_bumped_when_candidate_shape_changes():
    assert _QUERY_VERSION == "v2"
