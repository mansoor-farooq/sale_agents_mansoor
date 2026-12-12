from bench.run_bench import MIN_HUMAN_GOLD_ROWS, _validate_human_gold_rows


def _row(index: int, *, confirmed: str = "true", domain: str | None = None) -> dict[str, str]:
    return {
        "company_name": f"Company {index}",
        "expected_domain": domain or f"company-{index}.pk",
        "official_domain_confirmed": confirmed,
        "label_source": "owner_review",
        "labeler": "owner",
    }


def test_file_backed_gold_requires_150_rows():
    valid, reason = _validate_human_gold_rows([_row(index) for index in range(MIN_HUMAN_GOLD_ROWS - 1)])

    assert valid is False
    assert "150 unique labeled" in reason


def test_file_backed_gold_rejects_duplicate_or_malformed_labels():
    rows = [_row(index) for index in range(MIN_HUMAN_GOLD_ROWS)]
    rows[-1]["company_name"] = rows[0]["company_name"]
    valid, reason = _validate_human_gold_rows(rows)
    assert valid is False
    assert "duplicate company_name" in reason

    rows = [_row(index) for index in range(MIN_HUMAN_GOLD_ROWS)]
    rows[0]["official_domain_confirmed"] = "maybe"
    valid, reason = _validate_human_gold_rows(rows)
    assert valid is False
    assert "invalid official_domain_confirmed" in reason


def test_file_backed_gold_accepts_150_unique_human_labeled_rows():
    rows = [_row(index) for index in range(MIN_HUMAN_GOLD_ROWS)]
    rows[0]["official_domain_confirmed"] = "false"
    rows[0]["expected_domain"] = ""

    valid, reason = _validate_human_gold_rows(rows)

    assert valid is True
    assert reason == ""
