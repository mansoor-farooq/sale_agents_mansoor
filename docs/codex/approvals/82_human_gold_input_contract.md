# Slice 82 — Human-gold benchmark input contract

Status: `PENDING_REVIEW`

## What changed

- `apps/agent/bench/run_bench.py` now validates file-backed `gold.csv` input
  before metric calculation: at least 150 unique company names, parseable
  `official_domain_confirmed`, non-empty `label_source` and `labeler`, and an
  `expected_domain` for confirmed rows.
- Invalid or incomplete packets are passed to the report as zero effective gold
  rows, so precision/recall and the release gate remain `UNVERIFIED` rather than
  being calculated from partial labels.
- `apps/agent/bench/report.py` renders the contract status and reason. Existing
  in-memory synthetic metric fixtures remain unchanged.
- Added three offline validation tests in
  `apps/agent/tests/test_bench_input_validation.py`.

## What is next

- Owner must provide the real 150-company Karachi FMCG gold packet and frozen
  campaign result rows. No labels or company facts were generated here.
- After that packet is supplied, run the offline benchmark and review the KPI
  comparison/release gate.

## Verification

- Focused benchmark tests: `10 passed` (including the existing frozen-cohort
  assertion and the 3 new validation tests).
- Agent: `448 passed, 1 warning in 45.82s`.
- API: `20 suites passed, 119 tests passed` via `npx jest --runInBand`.
- Web typecheck: exit code `0` (`tsc --noEmit`).
- Web build: elevated local run completed successfully; `25/25` static pages
  generated. Existing React hook warnings remain non-blocking.
- `git diff --check`: exit code `0` (only normal LF/CRLF conversion warnings).
- Current empty `apps/agent/bench/gold.csv` check: `gold_rows=0,
  contract=UNVERIFIED`; no labels were created.
- Local health after verification: API `200`, Agent `200`, Web `/login` `200`.

## Existing pending packet audit

`apps/agent/bench/review/2026-12-12_karachi_review_cohort.json` was checked as
possible input but was not promoted to gold data: it has 150 pending rows but
only 148 unique company names, blank city evidence, and only 4 rows whose
source-provided industry text contains an owner-approved FMCG term. All 150
rows remain `PENDING_HUMAN_REVIEW`; no labels were copied into `gold.csv`.

## Limitations

- This slice does not create, edit, or infer any `seeds.csv`/`gold.csv` rows.
- Paid providers and Gemini remain disabled.
