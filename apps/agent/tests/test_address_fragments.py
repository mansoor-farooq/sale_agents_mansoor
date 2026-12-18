from sources.layer_g_website import _drop_prefix_fragments


def test_street_only_fragment_is_dropped_when_full_address_exists():
    full = "1.5 km pandoke road, off sue-e-asil road, lahore, punjab, pk"
    street = "1.5 km pandoke road, off sue-e-asil road"
    assert _drop_prefix_fragments([street, full]) == [full]


def test_unrelated_addresses_are_kept_in_order():
    a = "plot 1, karachi, sindh, pk"
    b = "office 2, lahore, punjab, pk"
    assert _drop_prefix_fragments([a, b, a]) == [a, b]


def test_lone_street_is_kept():
    street = "8-km jhang road"
    assert _drop_prefix_fragments([street]) == [street]
