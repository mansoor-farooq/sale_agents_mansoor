"""Offline CSV/JSON frozen cohort input tests; rows are in-memory test fixtures only."""

import csv
from io import StringIO
import json

import pytest

from bench import run_bench


class MemoryPath:
    def __init__(self, name, storage=None):
        self.name = name
        self.storage = storage if storage is not None else {}

    @property
    def suffix(self):
        return "." + self.name.rsplit(".", 1)[1] if "." in self.name else ""

    def __truediv__(self, child):
        return MemoryPath(f"{self.name}/{child}", self.storage)

    def open(self, *_args, **_kwargs):
        return StringIO(self.storage[self.name])

    def read_text(self, **_kwargs):
        return self.storage[self.name]

    def write_text(self, value, **_kwargs):
        self.storage[self.name] = value
        return len(value)

    def mkdir(self, **_kwargs):
        return None

    def exists(self):
        return self.name in self.storage

    def __str__(self):
        return self.name


def test_csv_frozen_cohort_emits_day7_kpi_comparison_without_gold_labels(monkeypatch):
    storage = {}
    bench_dir = MemoryPath("bench-output", storage)
    monkeypatch.setattr(run_bench, "BENCH_DIR", bench_dir)
    seeds = MemoryPath("seeds.csv", storage)
    gold = MemoryPath("gold.csv", storage)
    cohort = MemoryPath("frozen.csv", storage)
    baseline = MemoryPath("day1.json", storage)
    seeds.write_text("company_name,source_url,expected_domain,city,industry\n")
    gold.write_text("company_name,expected_domain,official_domain_confirmed,label_source,labeler\n")
    baseline.write_text(json.dumps({"metrics": {
        "discovery_recall_pct": 90,
        "official_domain_precision_pct": 90,
        "abstention_rate_pct": 10,
        "source_backed_contact_yield_pct": 80,
        "unsourced_contact_rate_pct": 0,
        "claim_freshness_30d_pct": 90,
    }}))
    headers = ["company_name", "resolved_domain", "domain_status", "contacts", "claims", "latency_ms", "run_metrics"]
    frozen_row = {
        "company_name": "Alpha Foods",
        "resolved_domain": "alpha.test",
        "domain_status": "PASS",
        "contacts": json.dumps([{
            "field": "email", "value": "sales@alpha.test",
            "source_url": "https://alpha.test/contact", "excerpt": "sales@alpha.test",
        }]),
        "claims": "[]",
        "latency_ms": "125",
        "run_metrics": json.dumps({
            "batch_seconds": 1.25,
            "paid_provider_calls": 0,
            "gemini_calls": 0,
            "gemini_daily_cap": 0,
            "source_errors": 0,
            "http_429s": 0,
            "robots_denied": 0,
            "blocked_count": 0,
        }),
    }
    stream = StringIO()
    writer = csv.DictWriter(stream, fieldnames=headers)
    writer.writeheader()
    writer.writerow(frozen_row)
    cohort.write_text(stream.getvalue())

    json_path, markdown_path = run_bench.run(
        "frozen-csv-test", seeds, gold, results_path=cohort, baseline_path=baseline
    )
    report = json.loads(json_path.read_text())
    markdown = markdown_path.read_text()

    assert report["seed_count"] == 0
    assert report["gold_count"] == 0
    assert report["official_domain_precision_pct"] is None
    assert report["discovery_recall_pct"] is None
    assert report["source_backed_contact_yield_pct"] == 100.0
    assert report["unsourced_contact_rate_pct"] == 0.0
    assert report["latency_p50_ms"] == 125.0
    assert report["batch_seconds"] == 1.25
    assert report["paid_provider_calls"] == 0
    assert report["release_gate"] == "UNVERIFIED"
    assert "| discovery_recall_pct | 90 | UNVERIFIED | UNVERIFIED | UNVERIFIED |" in markdown
    assert "## KPI comparison against baseline" in markdown
    assert "150-company Karachi FMCG gold set" in report["human_input_needed"]


@pytest.mark.parametrize("payload", [
    [{"company_name": "Alpha", "domain_status": "UNKNOWN", "contacts": [], "claims": []}],
    {"companies": [{"company_name": "Alpha", "domain_status": "UNKNOWN"}], "run_metrics": {"paid_provider_calls": 0}},
])
def test_json_frozen_cohort_accepts_list_and_object_shapes(payload):
    path = MemoryPath("frozen.json", {"frozen.json": json.dumps(payload)})

    rows, metrics = run_bench._read_results(path)

    assert rows[0]["company_name"] == "Alpha"
    if isinstance(payload, list):
        assert metrics == {}
    else:
        assert metrics == {"paid_provider_calls": 0}


def test_csv_rejects_non_json_contact_cells():
    path = MemoryPath("frozen.csv", {"frozen.csv": "company_name,contacts\nAlpha,not-json\n"})

    with pytest.raises(json.JSONDecodeError):
        run_bench._read_results(path)
