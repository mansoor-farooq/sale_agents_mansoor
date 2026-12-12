# 85 — Identity-deduplicate the human-review cohort

**Status:** PENDING_REVIEW — implemented; independent review is not required in
continuous mode.

## What was done

- Updated `apps/agent/bench/review_cohort.py` so `build_review_rows()` keeps
  the first valid row for each normalized company name and each explicit
  normalized domain. A candidate from a different approved source URL cannot
  create a duplicate company row.
- The exporter still validates source/provenance and explicit website URLs
  before deduplication. No facts are merged, no domain is guessed, and no
  human label is assigned.
- Added `apps/agent/tests/test_review_cohort_identity.py` covering the two
  duplicate paths: same company across source URLs and different names sharing
  one explicit domain.
- No benchmark seed/gold data, database rows, providers, keys, or existing
  tests were changed.

## Verification

- Focused tests: `17 passed, 1 warning in 0.69s` (exit 0).
- Agent full suite: `450 passed, 1 warning in 46.35s` (exit 0).
- API full suite: `21 suites passed, 121 tests passed` (exit 0).
- `git diff --check`: exit 0; only the existing LF/CRLF conversion warnings
  were emitted.

## What is next / limitations

- This only improves review-packet uniqueness. It does not label companies or
  make the benchmark gold set valid; the owner still must supply 150 human
  labels and frozen result rows.
- The first valid row wins when names/domains collide; source facts are not
  combined across records.
