# 40 — Website claim excerpt hard gate

**Status:** PENDING_REVIEW — implemented; independent reviewer has not issued a
separate PASS.

## What was done

- Updated `apps/agent/sources/layer_g_website.py` so `website_claims` retains a
  proposal only when its exact `passage`/`excerpt` is present in fetched page
  text or raw HTML and both field/value are present.
- Empty, missing, or non-verbatim proposals are excluded and recorded in
  `raw_data["website_claim_issues"]` with only field, source URL, and reason.
- Contact extraction remains separate and continues to require its own source
  URL, excerpt, and observed timestamp.
- Added `apps/agent/tests/test_grounded_website_claims.py` with two offline
  regressions for rejection and exact visible-text retention.

## Verification

- Focused tests: `2 passed, 1 warning in 0.95s` (exit 0).
- Agent full suite: `395 passed, 1 warning in 45.34s` (exit 0).
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116
  total` (exit 0).
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.
- Post-fix live pilot: `19` pages, `7` contacts, `15` retained claims,
  `empty_claim_excerpts=0`, `unsourced_contacts=0`, paid/Gemini calls `0`.
- Benchmark report: source-backed contact yield `75.0%`, unsourced-contact rate
  `0.0%`, claim freshness `100.0%`, release gate `UNVERIFIED`.

## Limitations

- Metadata/link proposals without a verbatim excerpt remain visible only as
  field-level issues; they are never treated as observed company facts.
- Official-domain precision/recall still needs the human-labeled 150-company
  cohort.
