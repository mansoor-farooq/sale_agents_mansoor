from __future__ import annotations

import argparse
import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import re

from bench.report import build_baseline_report, render_markdown

BENCH_DIR = Path(__file__).resolve().parent


def _read_rows(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def _explicit_true(value: object) -> bool:
    return value is True or str(value or "").strip().casefold() in {"true", "1", "yes"}


def _normalize_gold_rows(rows: list[dict[str, str]]) -> list[dict[str, str]]:
    """Accept the human-review packet without inferring unapproved domains."""
    normalized: list[dict[str, str]] = []
    for row in rows:
        item = dict(row)
        expected_domain = str(item.get("expected_domain") or "").strip()
        if not expected_domain and "domain" in item:
            item["expected_domain"] = (
                str(item.get("domain") or "").strip()
                if _explicit_true(item.get("official_domain_confirmed")) else ""
            )
        normalized.append(item)
    return normalized


def _json_cell(row: dict[str, str], field: str) -> list[dict]:
    raw = row.get(field)
    if not raw or not raw.strip():
        return []
    value = json.loads(raw)
    if not isinstance(value, list) or not all(isinstance(item, dict) for item in value):
        raise ValueError(f"CSV {field} cells must contain JSON arrays of objects")
    return value


def _read_results(path: Path | None) -> tuple[list[dict], dict]:
    if path is None:
        return [], {}
    if path.suffix.casefold() == ".csv":
        rows = []
        run_metrics: dict = {}
        with path.open("r", encoding="utf-8-sig", newline="") as stream:
            reader = csv.DictReader(stream)
            for raw in reader:
                row: dict = dict(raw)
                row["contacts"] = _json_cell(raw, "contacts")
                row["claims"] = _json_cell(raw, "claims")
                latency = row.get("latency_ms")
                if latency is not None and str(latency).strip():
                    try:
                        row["latency_ms"] = float(latency)
                    except (TypeError, ValueError) as exc:
                        raise ValueError("CSV latency_ms must be numeric") from exc
                encoded_metrics = (raw.get("run_metrics") or "").strip()
                if encoded_metrics:
                    parsed_metrics = json.loads(encoded_metrics)
                    if not isinstance(parsed_metrics, dict):
                        raise ValueError("CSV run_metrics cells must contain a JSON object")
                    if run_metrics and parsed_metrics != run_metrics:
                        raise ValueError("CSV run_metrics must be identical on every cohort row")
                    run_metrics = parsed_metrics
                rows.append(row)
        return rows, run_metrics

    payload = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(payload, list) and all(isinstance(row, dict) for row in payload):
        return payload, {}
    if not isinstance(payload, dict):
        raise ValueError("results JSON must be an object or a list of company objects")
    companies = payload.get("companies", [])
    run_metrics = payload.get("run_metrics", {})
    if not isinstance(companies, list) or not all(isinstance(row, dict) for row in companies):
        raise ValueError("results JSON companies must be a list of objects")
    if not isinstance(run_metrics, dict):
        raise ValueError("results JSON run_metrics must be an object")
    return companies, run_metrics


def run(variant: str, seeds_path: Path, gold_path: Path, *,
        results_path: Path | None = None,
        baseline_path: Path | None = None) -> tuple[Path, Path]:
    seed_rows = _read_rows(seeds_path)
    gold_rows = _normalize_gold_rows(_read_rows(gold_path))
    result_rows, run_metrics = _read_results(results_path)
    baseline = None
    if baseline_path is not None and baseline_path.exists():
        baseline = json.loads(baseline_path.read_text(encoding="utf-8"))
        if not isinstance(baseline, dict):
            raise ValueError("baseline JSON must be an object")
    report = build_baseline_report(
        len(seed_rows), len(gold_rows), variant,
        gold_rows=gold_rows, result_rows=result_rows,
        run_metrics=run_metrics, baseline=baseline,
    )
    timestamp = datetime.now(timezone.utc)
    prefix = f"{timestamp:%Y-%m-%d}_{re.sub(r'[^A-Za-z0-9_-]+', '-', variant).strip('-')}"
    report["run_at"] = timestamp.isoformat()
    runs_dir = BENCH_DIR / "runs"
    reports_dir = BENCH_DIR / "reports"
    runs_dir.mkdir(exist_ok=True)
    reports_dir.mkdir(exist_ok=True)
    json_path = runs_dir / f"{prefix}.json"
    markdown_path = reports_dir / f"{prefix}.md"
    json_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    markdown_path.write_text(render_markdown(report), encoding="utf-8")
    return json_path, markdown_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Compare frozen offline sales data benchmark inputs.")
    parser.add_argument("--variant", default="day1")
    parser.add_argument("--seeds", type=Path, default=BENCH_DIR / "seeds.csv")
    parser.add_argument("--gold", type=Path, default=BENCH_DIR / "gold.csv")
    parser.add_argument("--results", type=Path, default=None,
                        help="Optional frozen JSON or CSV cohort; no campaign is run.")
    parser.add_argument("--baseline", type=Path,
                        default=BENCH_DIR / "runs" / "2026-12-11_day1.json")
    args = parser.parse_args()
    json_path, markdown_path = run(
        args.variant, args.seeds, args.gold,
        results_path=args.results, baseline_path=args.baseline,
    )
    print(f"JSON report: {json_path}")
    print(f"Markdown report: {markdown_path}")
    print(f"Release gate: {json.loads(json_path.read_text(encoding='utf-8'))['release_gate']}")
    print("Campaign run: NOT RUN (offline frozen inputs only)")


if __name__ == "__main__":
    main()
