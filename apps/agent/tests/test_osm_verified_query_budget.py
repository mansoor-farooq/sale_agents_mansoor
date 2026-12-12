from sources.layer_j_osm import _FMCG_BUYER_OSM_FILTERS, _build_overpass_query


def test_verified_only_osm_query_uses_compact_bounded_payload():
    query = _build_overpass_query(
        (24.7, 66.8, 25.1, 67.4),
        _FMCG_BUYER_OSM_FILTERS,
        10,
        compact=True,
    )

    assert "[timeout:15]" in query
    assert "out tags center 20" in query
    assert "out meta center" not in query


def test_legacy_osm_query_shape_remains_unchanged_by_compact_option():
    query = _build_overpass_query(
        (24.7, 66.8, 25.1, 67.4),
        _FMCG_BUYER_OSM_FILTERS,
        10,
    )

    assert "[timeout:25]" in query
    assert "out meta center 30" in query
    assert "out tags center" not in query
