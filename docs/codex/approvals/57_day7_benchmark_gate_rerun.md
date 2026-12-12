# Slice 57 — Current Day 7 benchmark gate rerun

Status: PENDING_REVIEW
Date: 2026-12-12

## What was done

Re-ran the existing offline benchmark after Slice 56. No source rows, labels,
seed data, database records, paid providers, or Gemini calls were added.

Command:

```text
.venv\Scripts\python.exe -m bench.run_bench --variant day7
```

Exact command output:

```text
JSON report: E:\sale_agents\apps\agent\bench\runs\2026-12-12_day7.json
Markdown report: E:\sale_agents\apps\agent\bench\reports\2026-12-12_day7.md
Release gate: UNVERIFIED
Campaign run: NOT RUN (offline frozen inputs only)
```

## Measured result

- Seed rows: `0`
- Human-labeled gold rows: `0`
- Discovery, official-domain precision, abstention, contact yield, freshness,
  latency, source errors, and regression gate: `UNVERIFIED`
- Paid-provider calls: `0`
- Gemini calls / cap: `0 / 0`
- Required human input remains the 150-company Karachi FMCG gold set plus
  frozen campaign result rows.

The generated artifacts are:

- `apps/agent/bench/runs/2026-12-12_day7.json`
- `apps/agent/bench/reports/2026-12-12_day7.md`

## Verification inherited for this slice

The code path was fully verified immediately before this report refresh:

```text
Agent: 416 passed, 1 warning in 45.48s
API: Test Suites: 19 passed, 19 total; Tests: 116 passed, 116 total
git diff --check: exit code 0
```

The benchmark intentionally remains unverified rather than fabricating KPI
values. No web build was needed because this slice touched no web files.
