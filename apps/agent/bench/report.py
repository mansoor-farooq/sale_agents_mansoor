from __future__ import annotations

from datetime import datetime, timezone
import math
import re
from statistics import median
from typing import Any


_ABSTAINED = {"", "UNKNOWN", "ABSTAIN", "ABSTAINED", "NEEDS_REVIEW", "NEEDS_EVIDENCE", "PENDING"}
_RELEASE_RATES = {
    "discovery_recall_pct": "higher",
    "official_domain_precision_pct": "higher",
    "source_backed_contact_yield_pct": "higher",
    "unsourced_contact_rate_pct": "lower",
    "claim_freshness_30d_pct": "higher",
}
_COMPARISON_KPIS = (
    "discovery_recall_pct", "official_domain_precision_pct", "abstention_rate_pct",
    "source_backed_contact_yield_pct", "unsourced_contact_rate_pct",
    "claim_freshness_30d_pct", "median_claim_age_days", "latency_p50_ms",
    "latency_p95_ms", "batch_seconds", "paid_provider_calls", "gemini_calls",
    "gemini_daily_cap", "source_errors", "http_429s", "robots_denied", "blocked_count",
)


def _percent(numerator: int, denominator: int) -> float | None:
    return round(100 * numerator / denominator, 2) if denominator else None


def _domain(value: Any) -> str:
    return str(value or "").strip().casefold().removeprefix("https://").removeprefix("http://").split("/", 1)[0].removeprefix("www.")


def _name(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip().casefold())


def _parse_date(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)


def _contact_is_sourced(contact: dict[str, Any]) -> bool:
    urls = contact.get("source_urls") or [contact.get("source_url")]
    excerpts = contact.get("excerpts") or [contact.get("excerpt")]
    return (any(isinstance(url, str) and url.strip() for url in urls)
            and any(isinstance(excerpt, str) and excerpt.strip() for excerpt in excerpts))


def _contact_key(contact: dict[str, Any]) -> tuple[str, str]:
    field = str(contact.get("field") or contact.get("type") or "").strip().casefold()
    value = re.sub(r"\s+", "", str(contact.get("value") or "").strip().casefold())
    return field, value


def _dedupe_contacts(contacts: Any) -> list[dict[str, Any]]:
    unique: dict[tuple[str, str], dict[str, Any]] = {}
    for contact in contacts or []:
        if not isinstance(contact, dict) or not _contact_key(contact)[1]:
            continue
        key = _contact_key(contact)
        merged = unique.setdefault(key, {**contact, "source_urls": [], "excerpts": []})
        for field in ("source_url", "source_urls"):
            value = contact.get(field)
            values = value if isinstance(value, list) else [value]
            for item in values:
                if isinstance(item, str) and item.strip() and item not in merged["source_urls"]:
                    merged["source_urls"].append(item)
        for field in ("excerpt", "excerpts"):
            value = contact.get(field)
            values = value if isinstance(value, list) else [value]
            for item in values:
                if isinstance(item, str) and item.strip() and item not in merged["excerpts"]:
                    merged["excerpts"].append(item)
    return list(unique.values())


def _human_bool(value: Any) -> bool | None:
    if value is True or str(value).strip().casefold() in {"true", "1", "yes"}:
        return True
    if value is False or str(value).strip().casefold() in {"false", "0", "no"}:
        return False
    return None


def _metrics(gold_rows: list[dict[str, Any]], result_rows: list[dict[str, Any]],
             run_metrics: dict[str, Any], now: datetime) -> dict[str, Any]:
    metrics: dict[str, Any] = {
        "discovery_recall_pct": None,
        "official_domain_precision_pct": None,
        "abstention_rate_pct": None,
        "source_backed_contact_yield_pct": None,
        "unsourced_contact_rate_pct": None,
        "claim_freshness_30d_pct": None,
        "median_claim_age_days": None,
        "latency_p50_ms": None,
        "latency_p95_ms": None,
        "batch_seconds": run_metrics.get("batch_seconds"),
    }

    if gold_rows and result_rows:
        discovered_domains = {_domain(row.get("resolved_domain") or row.get("expected_domain"))
                              for row in result_rows}
        discovered_names = {_name(row.get("company_name")) for row in result_rows}
        matched = sum(
            bool((_domain(row.get("expected_domain")) and _domain(row.get("expected_domain")) in discovered_domains)
                 or (_name(row.get("company_name")) and _name(row.get("company_name")) in discovered_names))
            for row in gold_rows
        )
        metrics["discovery_recall_pct"] = _percent(matched, len(gold_rows))

    if result_rows:
        non_abstained = [row for row in result_rows
                         if str(row.get("domain_status") or "").strip().upper() not in _ABSTAINED]
        metrics["abstention_rate_pct"] = _percent(len(result_rows) - len(non_abstained), len(result_rows))

        labeled_gold = [row for row in gold_rows if _human_bool(row.get("official_domain_confirmed")) is not None]
        gold_by_name = {_name(row.get("company_name")): row for row in labeled_gold if _name(row.get("company_name"))}
        gold_by_domain = {_domain(row.get("expected_domain")): row for row in labeled_gold
                          if _domain(row.get("expected_domain"))}
        predicted_official = []
        for row in result_rows:
            if str(row.get("domain_status") or "").strip().upper() != "PASS":
                continue
            gold = gold_by_name.get(_name(row.get("company_name"))) or gold_by_domain.get(
                _domain(row.get("resolved_domain")))
            if gold is not None:
                predicted_official.append(
                    _human_bool(gold.get("official_domain_confirmed")) is True
                    and _domain(row.get("resolved_domain")) == _domain(gold.get("expected_domain"))
                )
        metrics["official_domain_precision_pct"] = _percent(
            sum(predicted_official), len(predicted_official))

        contacts = [contact for row in result_rows for contact in _dedupe_contacts(row.get("contacts"))]
        source_backed = [contact for contact in contacts if _contact_is_sourced(contact)]
        metrics["source_backed_contact_yield_pct"] = _percent(
            sum(any(_contact_is_sourced(contact) for contact in _dedupe_contacts(row.get("contacts")))
                for row in result_rows), len(result_rows))
        metrics["unsourced_contact_rate_pct"] = _percent(len(contacts) - len(source_backed), len(contacts))

        claims = [claim for row in result_rows for claim in (row.get("claims") or [])
                  if isinstance(claim, dict)]
        ages = []
        for claim in claims:
            observed = _parse_date(claim.get("observed_at"))
            if observed is not None:
                age = (now - observed).total_seconds() / 86400
                if age >= 0:
                    ages.append(age)
        metrics["claim_freshness_30d_pct"] = _percent(sum(age <= 30 for age in ages), len(ages))
        metrics["median_claim_age_days"] = round(median(ages), 2) if ages else None

        latencies = sorted(float(row["latency_ms"]) for row in result_rows
                           if isinstance(row.get("latency_ms"), (int, float))
                           and math.isfinite(float(row["latency_ms"])) and float(row["latency_ms"]) >= 0)
        if latencies:
            metrics["latency_p50_ms"] = round(_quantile(latencies, 0.50), 2)
            metrics["latency_p95_ms"] = round(_quantile(latencies, 0.95), 2)

    return metrics


def _quantile(values: list[float], q: float) -> float:
    """Linear-interpolated quantile (same definition as common analytics tools)."""
    if len(values) == 1:
        return values[0]
    position = (len(values) - 1) * q
    lower = math.floor(position)
    upper = math.ceil(position)
    return values[lower] + (values[upper] - values[lower]) * (position - lower)


def _release_gate(metrics: dict[str, Any], baseline: dict[str, Any] | None,
                  paid_provider_calls: int) -> tuple[str, list[str]]:
    if paid_provider_calls > 0:
        return "FAIL", ["paid_provider_calls must be 0"]
    if not isinstance(baseline, dict):
        return "UNVERIFIED", ["Day 1 KPI baseline is missing or has no human-labeled metrics"]
    baseline_metrics = baseline.get("metrics") if isinstance(baseline.get("metrics"), dict) else baseline
    regressions: list[str] = []
    missing = []
    for key, direction in _RELEASE_RATES.items():
        current, previous = metrics.get(key), baseline_metrics.get(key)
        if not isinstance(current, (int, float)) or not isinstance(previous, (int, float)):
            missing.append(key)
            continue
        delta = current - previous
        if (direction == "higher" and delta < -2) or (direction == "lower" and delta > 2):
            regressions.append(key)
    if regressions:
        return "FAIL", regressions
    if missing:
        return "UNVERIFIED", ["baseline comparison missing: " + ", ".join(missing)]
    return "PASS", []


def _kpi_comparison(metrics: dict[str, Any], run_metrics: dict[str, Any],
                    baseline: dict[str, Any] | None) -> list[dict[str, Any]]:
    baseline = baseline if isinstance(baseline, dict) else {}
    baseline_metrics = baseline.get("metrics") if isinstance(baseline.get("metrics"), dict) else baseline
    baseline_run = baseline.get("run_metrics") if isinstance(baseline.get("run_metrics"), dict) else baseline_metrics
    current = {**metrics, **{
        key: run_metrics.get(key) for key in (
            "paid_provider_calls", "gemini_calls", "gemini_daily_cap", "source_errors",
            "http_429s", "robots_denied", "blocked_count",
        )
    }}
    result = []
    for key in _COMPARISON_KPIS:
        previous = baseline_metrics.get(key, baseline_run.get(key))
        actual = current.get(key)
        delta = round(float(actual) - float(previous), 2) if isinstance(actual, (int, float)) and isinstance(previous, (int, float)) else None
        if actual is None or previous is None:
            status = "UNVERIFIED"
        elif key in _RELEASE_RATES:
            direction = _RELEASE_RATES[key]
            regressed = (delta < -2 if direction == "higher" else delta > 2)
            status = "FAIL" if regressed else "PASS"
        else:
            status = "MEASURED"
        result.append({"metric": key, "baseline": previous, "current": actual,
                       "delta": delta, "status": status})
    return result


def build_baseline_report(seed_count: int, gold_count: int, variant: str, *,
                          gold_rows: list[dict[str, Any]] | None = None,
                          result_rows: list[dict[str, Any]] | None = None,
                          run_metrics: dict[str, Any] | None = None,
                          baseline: dict[str, Any] | None = None,
                          gold_input_status: str | None = None,
                          gold_input_reason: str | None = None,
                          now: datetime | None = None) -> dict[str, Any]:
    """Calculate metrics only from supplied frozen rows; absent evidence stays null."""
    gold_rows = gold_rows or []
    result_rows = result_rows or []
    run_metrics = run_metrics or {}
    now = now or datetime.now(timezone.utc)
    metrics = _metrics(gold_rows, result_rows, run_metrics, now)
    paid_provider_calls = int(run_metrics.get("paid_provider_calls", 0) or 0)
    gemini_calls = int(run_metrics.get("gemini_calls", 0) or 0)
    gemini_daily_cap = run_metrics.get("gemini_daily_cap", 0)
    gate, regressions = _release_gate(metrics, baseline, paid_provider_calls)
    kpi_comparison = _kpi_comparison(metrics, run_metrics, baseline)
    has_campaign_data = bool(result_rows)
    if gold_input_status and gold_input_status != "VALID":
        human_input_needed = gold_input_reason or (
            "Provide a human-labeled 150-company Karachi FMCG gold set and frozen campaign result rows."
        )
    elif gold_count == 0 or not result_rows:
        human_input_needed = "Provide a human-labeled 150-company Karachi FMCG gold set and frozen campaign result rows."
    else:
        human_input_needed = ""
    return {
        "variant": variant,
        "seed_count": seed_count,
        "gold_count": gold_count,
        **metrics,
        "precision": metrics["official_domain_precision_pct"],
        "precision_status": ("COMPUTED" if metrics["official_domain_precision_pct"] is not None
                             else "UNVERIFIED"),
        "coverage": metrics["discovery_recall_pct"],
        "contact_yield": metrics["source_backed_contact_yield_pct"],
        "freshness": metrics["claim_freshness_30d_pct"],
        "turnaround": metrics["batch_seconds"],
        "paid_provider_calls": paid_provider_calls,
        "gemini_calls": gemini_calls,
        "gemini_daily_cap": gemini_daily_cap,
        "source_errors": run_metrics.get("source_errors") if has_campaign_data else None,
        "http_429s": run_metrics.get("http_429s") if has_campaign_data else None,
        "robots_denied": run_metrics.get("robots_denied") if has_campaign_data else None,
        "blocked_count": run_metrics.get("blocked_count") if has_campaign_data else None,
        "release_gate": gate,
        "regressions": regressions,
        "kpi_comparison": kpi_comparison,
        "gold_input_status": gold_input_status or "NOT_APPLICABLE",
        "gold_input_reason": gold_input_reason or "",
        "human_input_needed": human_input_needed,
        "note": ("No campaign result rows were supplied; operational KPIs are UNVERIFIED."
                 if not result_rows else "Metrics are calculated from supplied frozen rows only."),
    }


def render_markdown(report: dict[str, Any]) -> str:
    def value(key: str, suffix: str = "") -> str:
        item = report.get(key)
        return "UNVERIFIED" if item is None else f"{item}{suffix}"

    lines = [
        f"# Day 7 Benchmark: {report['variant']}",
        "",
        f"- Seed rows: {report['seed_count']}",
        f"- Human-labeled gold rows: {report['gold_count']}",
        f"- Gold input contract: {report.get('gold_input_status', 'NOT_APPLICABLE')}",
        f"- Discovery recall / coverage: {value('discovery_recall_pct', '%')}",
        f"- Non-abstained official-domain precision: {value('official_domain_precision_pct', '%')}",
        f"- Official-domain abstention rate: {value('abstention_rate_pct', '%')}",
        f"- Source-backed contact yield: {value('source_backed_contact_yield_pct', '%')}",
        f"- Unsourced-contact rate: {value('unsourced_contact_rate_pct', '%')}",
        f"- Claims observed within 30 days: {value('claim_freshness_30d_pct', '%')}",
        f"- Median claim age: {value('median_claim_age_days', ' days')}",
        f"- Per-company latency p50 / p95: {value('latency_p50_ms', ' ms')} / {value('latency_p95_ms', ' ms')}",
        f"- End-to-end batch time: {value('batch_seconds', ' seconds')}",
        f"- Paid-provider calls: {report['paid_provider_calls']}",
        f"- Gemini calls / daily cap: {report['gemini_calls']} / {report['gemini_daily_cap']}",
        f"- Source errors / HTTP 429 / robots denied / blocked: {value('source_errors')} / {value('http_429s')} / {value('robots_denied')} / {value('blocked_count')}",
        f"- 2-percentage-point release gate: {report['release_gate']}",
        f"- Regression details: {', '.join(report['regressions']) or 'none observed'}",
        "",
        report["note"],
        report.get("human_input_needed") or "",
        "",
        "## KPI comparison against baseline",
        "",
        "| KPI | Baseline | Current | Delta | Gate |",
        "|---|---:|---:|---:|---|",
    ]
    for row in report.get("kpi_comparison") or []:
        def cell(value):
            return "UNVERIFIED" if value is None else str(value)
        lines.append(
            f"| {row['metric']} | {cell(row['baseline'])} | {cell(row['current'])} "
            f"| {cell(row['delta'])} | {row['status']} |"
        )
    lines.append("")
    return "\n".join(lines)
