# 13 — Offline frozen-cohort benchmark input

**Status:** PENDING_REVIEW — implemented and locally verified; independent audit
not run.

## What was done

`apps/agent/bench/run_bench.py:30-74` now reads owner-supplied CSV or JSON
cohorts without changing seed/gold files. CSV contact/claim cells are parsed as
JSON and malformed cells fail visibly. `apps/agent/bench/report.py:204-237`
adds the Day 1 KPI comparison table to the existing report. The new
`apps/agent/tests/test_bench_frozen_cohort.py:1-143` covers CSV, JSON list/object,
malformed cells, exact KPI output, and empty gold labels.

## Verification / open points

- Focused benchmark tests: `4 passed, 1 warning in 0.64s`.
- Offline CLI: `.venv\\Scripts\\python.exe -m bench.run_bench --variant day7`
  exited `0`; it wrote
  `apps/agent/bench/runs/2026-12-12_day7.json` and
  `apps/agent/bench/reports/2026-12-12_day7.md`, reported `Release gate:
  UNVERIFIED`, and explicitly printed `Campaign run: NOT RUN (offline frozen
  inputs only)`.
- Agent full suite after all current-turn changes: `357 passed, 1 warning in
  44.70s`; exit 0.
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 113 passed, 113
  total`; exit 0.
- `git diff --check`: exit 0; Git emitted LF/CRLF conversion warnings.
- No synthetic rows were written to `bench/seeds.csv` or `bench/gold.csv`.

## Next / limitations

The 150-company Karachi FMCG human gold set and frozen result rows remain
required. Until supplied, precision/recall and the release regression gate stay
`UNVERIFIED`; no live campaign or Gemini quota result is claimed.
