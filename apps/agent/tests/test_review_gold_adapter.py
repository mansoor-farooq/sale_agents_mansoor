from bench.run_bench import _normalize_gold_rows


def test_review_packet_maps_domain_only_for_explicit_true_label():
    rows = _normalize_gold_rows([
        {
            "company_name": "Alpha Foods",
            "domain": "alpha.example",
            "official_domain_confirmed": "YES",
        }
    ])
    assert rows[0]["expected_domain"] == "alpha.example"


def test_review_packet_false_or_blank_label_stays_without_expected_domain():
    rows = _normalize_gold_rows([
        {
            "company_name": "False Foods",
            "domain": "false.example",
            "official_domain_confirmed": "NO",
        },
        {
            "company_name": "Unknown Foods",
            "domain": "unknown.example",
            "official_domain_confirmed": "",
        },
    ])
    assert rows[0]["expected_domain"] == ""
    assert rows[1]["expected_domain"] == ""


def test_existing_normalized_gold_row_is_preserved():
    row = {
        "company_name": "Reviewed Foods",
        "expected_domain": "approved.example",
        "official_domain_confirmed": "NO",
        "label_source": "https://registry.example/row/1",
    }
    assert _normalize_gold_rows([row]) == [row]
