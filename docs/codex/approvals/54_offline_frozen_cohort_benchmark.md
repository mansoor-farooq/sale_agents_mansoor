# Slice 54 — Offline frozen-cohort benchmark input

Status: `PENDING_REVIEW` (continuous mode)

## What was done

- `apps/agent/bench/run_bench.py` accepts a supplied frozen CSV or JSON cohort
  through `--results` without running a campaign.
- CSV JSON-array cells for contacts/claims and numeric latency are validated;
  JSON list/object shapes are accepted; malformed contact cells fail visibly.
- `apps/agent/bench/report.py` receives the frozen rows and keeps precision,
  recall, and the release gate `UNVERIFIED` when seed/gold labels are empty.
- Tests use only in-memory fixtures; no rows were added to `bench/seeds.csv` or
  `bench/gold.csv`.

## Verification

- Focused test: `4 passed, 1 warning in 0.59s`
  (`pytest -q tests/test_bench_frozen_cohort.py`)
- Agent full suite: `410 passed, 1 warning in 45.55s`
- API full suite: `19 suites passed; 116 tests passed` (Jest reported 17.622s)
- `git diff --check`: exit code `0`

## What is next

- Run the CLI against owner-supplied frozen rows when available.
- Keep the release gate `UNVERIFIED` until the 150-company human gold set and
  frozen result rows are supplied.

## Known limitations

- No human-labeled cohort is present, so benchmark precision/coverage cannot
  be claimed.
- No production campaign or paid/Gemini provider call was made.
