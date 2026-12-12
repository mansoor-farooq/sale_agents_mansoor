# Slice 29 — HQ versus operating-city attribution

Status: `PENDING_REVIEW`

## What was done

- Appended Slice 10 to `docs/codex/TASK.md`.
- Updated `apps/agent/tools/page_facts.py` so a standalone `located ... city`
  statement becomes `company.operating_city`; address/head-office/registered-
  office statements remain `company.city`. Existing regional/branch/depot/
  warehouse/factory operating-city behavior remains unchanged.
- Added `apps/agent/tests/test_hq_operating_city.py` covering Karachi HQ plus
  Lahore operating site, head-office attribution, E3 matching operating city,
  and contradictory HQ cities remaining `UNKNOWN`.

## Verification

- Focused tests: `16 passed, 1 warning`.
- Agent full suite: `369 passed, 1 warning in 45.40s` (exit code `0`).
- API `npx jest --runInBand`: `Test Suites: 19 passed, 19 total`; `Tests: 116
  passed, 116 total`; exit code `0`.
- `git diff --check`: exit code `0`; only existing LF/CRLF conversion warnings.
- No paid API, Gemini, database, migration, seed, dependency, or key action.

## Real-data effect

Millac's observed Karachi head office and Lahore operating location no longer
create a false scalar `company.city` conflict. The confirmed ICP still remains
`NEEDS_EVIDENCE` because operation, industry, and business-type claims are not
all deterministically verified from the site.
