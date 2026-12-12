"""Offline checks for Wikidata filter ordering and bounded queries."""

from sources.layer_l_wikidata import _build_query


def test_country_industry_filter_is_applied_before_limit():
    query = _build_query("Pakistan", 25, ("food", "FMCG"))
    first_filter = query.index('CONTAINS(LCASE(STR(?industryLabel)), "food")')
    limit_position = query.rindex("LIMIT 25")
    assert first_filter < limit_position
    assert query.count("SELECT DISTINCT") == 1
    assert "wdt:P17 wd:Q843" in query
    assert "wdt:P31 wd:Q4830453" in query
    assert "wdt:P856 ?website" in query


def test_country_query_without_industry_keeps_optional_industry_and_limit():
    query = _build_query("Pakistan", 10, ())
    assert "OPTIONAL" in query
    assert "CONTAINS(LCASE(STR(?industryLabel))" not in query
    assert query.rstrip().endswith("LIMIT 10")
