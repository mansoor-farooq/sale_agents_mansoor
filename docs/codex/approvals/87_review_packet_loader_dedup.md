# 87 — Deduplicate already-exported review packets

**Status:** PENDING_REVIEW — implemented in continuous mode.

## What was done

- Refactored the shared review-row identity dedupe helper in
  `apps/agent/bench/review_cohort.py` and applied it both to fresh candidates
  and to `load_review_packet()` for existing pending JSON envelopes.
- Every existing row is validated before dedupe; the first valid normalized
  company name/explicit domain wins. Facts are not merged and human labels stay
  blank.
- Added an offline regression proving a packet with duplicate source URLs is
  reduced to one row when loaded.
- No benchmark seed/gold data, database rows, keys, or provider calls were
  changed.

## Verification

- Focused tests: `18 passed, 1 warning in 0.70s` (exit 0).
- Agent full suite: `451 passed, 1 warning in 46.39s` (exit 0).
- API full suite: `22 suites passed, 122 tests passed` (exit 0).
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.

## Limitation

This makes existing packets structurally unique but does not create human
labels. The benchmark remains `UNVERIFIED` until the owner supplies 150 labels
and frozen result rows.
