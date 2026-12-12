# 88 — Preserve bounded review-export validation

**Status:** PENDING_REVIEW — implemented in continuous mode.

## What was done

- `build_review_rows()` now stops validating input after the requested number
  of unique identity-deduplicated rows is reached. Later malformed candidates
  cannot fail a bounded export that is already full.
- Rows that are actually considered still pass the existing source, URL, and
  provenance checks; no facts or labels are inferred.
- Added an offline regression for a valid first row followed by a malformed row
  at `limit=1`.

## Verification

- Focused test: `19 passed, 1 warning in 0.66s` (exit 0).
- Agent full suite: `452 passed, 1 warning in 46.24s` (exit 0).
- API full suite: `22 suites passed, 122 tests passed` (exit 0).
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.

## Limitation

The benchmark still needs 150 human labels and frozen result rows; this slice
only preserves bounded review-packet preparation behavior.
