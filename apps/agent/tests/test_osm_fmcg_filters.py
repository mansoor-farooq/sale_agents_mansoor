from sources.layer_j_osm import _FMCG_BUYER_OSM_FILTERS, _osm_filters_for_industry


def test_fmcg_and_consumer_goods_use_buyer_focused_osm_tags():
    for industry in ("FMCG", "consumer goods", "beverages", "tea", "spices", "biscuits", "confectionery", "food"):
        filters = _osm_filters_for_industry(industry)
        assert filters == _FMCG_BUYER_OSM_FILTERS
        assert any('industrial' in item for item in filters)
        assert any('wholesale' in item or 'distributor' in item for item in filters)
        assert not any('restaurant' in item or 'cafe' in item for item in filters)


def test_unrelated_legacy_industry_filters_remain_unchanged():
    assert _osm_filters_for_industry("restaurant") == ('["amenity"~"restaurant|cafe|fast_food"]',)
    assert _osm_filters_for_industry("logistics") == (
        '["office"="logistics"]',
        '["industrial"~"warehouse|logistics"]',
    )
