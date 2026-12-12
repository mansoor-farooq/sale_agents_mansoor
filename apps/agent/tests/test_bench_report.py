from datetime import datetime, timedelta, timezone

from bench.report import build_baseline_report, render_markdown


NOW = datetime(2026, 12, 11, tzinfo=timezone.utc)


def _company(name, domain, status, confirmed, contacts, claims, latency):
    return {
        "company_name": name,
        "resolved_domain": domain,
        "domain_status": status,
        "domain_confirmed": confirmed,
        "contacts": contacts,
        "claims": claims,
        "latency_ms": latency,
    }


def test_empty_labels_report_unverified_without_inventing_kpis():
    report = build_baseline_report(0, 0, "day7")

    assert report["discovery_recall_pct"] is None
    assert report["official_domain_precision_pct"] is None
    assert report["abstention_rate_pct"] is None
    assert report["release_gate"] == "UNVERIFIED"
    assert report["paid_provider_calls"] == 0
    assert "150-company Karachi FMCG gold set" in report["human_input_needed"]
    assert "UNVERIFIED" in render_markdown(report)


def test_synthetic_in_memory_rows_compute_kpis_and_detect_regression():
    companies = [
        _company("Alpha Foods", "alpha.test", "PASS", True,
                 [{"type": "email", "value": "sales@alpha.test", "source_url": "https://alpha.test/contact",
                   "excerpt": "Email sales@alpha.test"},
                  {"type": "email", "value": "sales@alpha.test"},
                  {"type": "phone", "value": "+92210000000"}],
                 [{"observed_at": (NOW - timedelta(days=10)).isoformat()}], 100),
        _company("Beta Beverages", "beta.test", "PASS", False,
                 [{"type": "email", "value": "info@beta.test"}],
                 [{"observed_at": (NOW - timedelta(days=40)).isoformat()}], 300),
        _company("Gamma Foods", "", "UNKNOWN", False, [], [], 500),
    ]
    gold = [
        {"company_name": "Alpha Foods", "expected_domain": "alpha.test", "official_domain_confirmed": "true"},
        {"company_name": "Beta Beverages", "expected_domain": "beta.test", "official_domain_confirmed": "false"},
        {"company_name": "Missing Goods", "expected_domain": "missing.test", "official_domain_confirmed": "true"},
    ]
    baseline = {
        "discovery_recall_pct": 60,
        "official_domain_precision_pct": 60,
        "source_backed_contact_yield_pct": 60,
        "unsourced_contact_rate_pct": 10,
        "claim_freshness_30d_pct": 60,
    }

    report = build_baseline_report(
        seed_count=0,
        gold_count=len(gold),
        variant="synthetic-test-only",
        gold_rows=gold,
        result_rows=companies,
        run_metrics={"batch_seconds": 1.25, "paid_provider_calls": 0, "gemini_calls": 0,
                     "gemini_daily_cap": 0, "source_errors": 2, "http_429s": 1,
                     "robots_denied": 3, "blocked_count": 4},
        baseline=baseline,
        now=NOW,
    )

    assert report["discovery_recall_pct"] == 66.67
    assert report["official_domain_precision_pct"] == 50.0
    assert report["abstention_rate_pct"] == 33.33
    assert report["source_backed_contact_yield_pct"] == 33.33
    assert report["unsourced_contact_rate_pct"] == 66.67
    assert report["claim_freshness_30d_pct"] == 50.0
    assert report["median_claim_age_days"] == 25.0
    assert report["latency_p50_ms"] == 300.0
    assert report["latency_p95_ms"] == 480.0
    assert report["batch_seconds"] == 1.25
    assert report["paid_provider_calls"] == 0
    assert report["gemini_calls"] == 0
    assert report["gemini_daily_cap"] == 0
    assert report["source_errors"] == 2
    assert report["http_429s"] == 1
    assert report["robots_denied"] == 3
    assert report["blocked_count"] == 4
    assert report["release_gate"] == "FAIL"
    assert "unsourced_contact_rate_pct" in report["regressions"]


def test_missing_baseline_metrics_stay_unverified_and_paid_calls_fail_gate():
    empty = build_baseline_report(0, 0, "day7", baseline={})
    assert empty["release_gate"] == "UNVERIFIED"

    paid = build_baseline_report(0, 0, "day7", run_metrics={"paid_provider_calls": 1})
    assert paid["release_gate"] == "FAIL"
    assert paid["regressions"] == ["paid_provider_calls must be 0"]
