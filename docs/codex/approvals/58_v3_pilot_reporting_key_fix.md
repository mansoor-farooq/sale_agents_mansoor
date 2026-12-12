# Slice 58 — v3 pilot crawl-coverage reporting key fix

Status: PENDING_REVIEW
Date: 2026-12-12

## What was done

- `apps/agent/bench/review/run_icp_v3.py` now reads the crawler's authoritative
  `website_crawl.pages_read` list and only falls back to legacy `pages` fixture
  data when needed. No crawl or extraction behavior changed.
- Added `apps/agent/tests/test_v3_pilot_reporting.py` covering both summary
  shapes and empty input.
- The generated v3 artifacts were refreshed from the same five public URLs.

## Verification

Focused tests:

```text
3 passed, 1 warning in 1.45s
```

Full agent suite:

```text
418 passed, 1 warning in 45.64s
```

API suite:

```text
Test Suites: 19 passed, 19 total
Tests:       116 passed, 116 total
Snapshots:   0 total
Time:        16.845 s, estimated 18 s
Ran all test suites.
```

Diff check:

```text
git diff --check: exit code 0
```

## Same free-only v3 pilot

```text
Fusion Beverages NEEDS_EVIDENCE contacts 0 A5 0 A7 0
National Foods (parked) NEEDS_EVIDENCE contacts 0 A5 0 A7 0
Shan Foods PASS contacts 1 A5 1 A7 0
Tapal Tea PASS contacts 3 A5 1 A7 0
National Foods (live candidate) NEEDS_EVIDENCE contacts 0 A5 0 A7 0
SUMMARY {"batch_seconds": 151.012, "pass": 2, "contacts": 4, "a5": 2, "a7": 0, "ledger": {}}
```

Corrected `pages_read` counts in the generated inspection artifact are:

- Fusion: `1` (six not-found paths remain visible)
- Parked National: `3`
- Shan: `8` (one not-found path)
- Tapal: `4` (two login-required and one not-found path)
- `nfoods.com`: `0` with visible `BLOCKED`

Paid-provider calls and Gemini calls remained zero. Fusion remains
`NEEDS_EVIDENCE` because no explicit current operation statement was observed;
no inference was added.
