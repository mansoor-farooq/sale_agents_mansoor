# 37 — Reviewed-packet benchmark adapter

**Status:** PENDING_REVIEW — implemented; independent reviewer has not issued a
separate PASS.

## What was done

- Added `_normalize_gold_rows()` to `apps/agent/bench/run_bench.py`.
- When a supplied gold CSV is the human-review packet shape, `domain` becomes
  `expected_domain` only for an explicit human `official_domain_confirmed` value
  of `YES`, `true`, or `1`.
- False or blank labels leave `expected_domain` empty; no official domain is
  inferred. Already-normalized gold rows are preserved unchanged.
- Added `apps/agent/tests/test_review_gold_adapter.py` with three offline tests.
- Ran the actual 150-row review CSV through the benchmark runner without
  touching `bench/gold.csv`:
  `bench/runs/2026-12-12_reviewed_packet_smoke.json` and its markdown report.
- Added `apps/agent/bench/review/2026-12-12_karachi_review_instructions.md`
  with the exact evidence and labeling contract for the owner/reviewer.

## Verification

- Focused adapter tests: `3 passed, 1 warning` (exit 0).
- Agent full suite: `391 passed, 1 warning in 46.09s` (exit 0).
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116
  total` (exit 0).
- Reviewed-packet smoke: `gold_count=150`, `release_gate=UNVERIFIED`,
  `paid_provider_calls=0`, `gemini_calls=0`; no campaign run occurred.
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.
- No web files changed, so web typecheck/build were not rerun.
- No paid provider, Gemini, database, migration, seed, or key access was used.

## What is next / limitations

- The smoke report correctly remains `UNVERIFIED` because the packet has no
  human labels and no frozen campaign result rows.
- The adapter does not label rows, overwrite `bench/gold.csv`, or treat source
  domains as official without an explicit human approval.
