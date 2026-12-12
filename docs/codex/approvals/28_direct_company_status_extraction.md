# Slice 28 — Grounded direct corporate-status extraction

Status: `PENDING_REVIEW`

## What was done

- Appended Slice 9 to `docs/codex/TASK.md`.
- Updated `apps/agent/tools/page_facts.py` to emit `entity_type=Company` only
  for a direct first-party `we/our company/our business/the company is/are ...
  Company` sentence with a non-empty corporate descriptor.
- Relation/third-party wording (`customer`, `partnering`, `vendor`, `serving`,
  `hiring`, `for`, `of`, `to`, `with`) and future/negated sentences remain
  rejected. Entity status alone does not create an operation claim or pass E1.
- Added `apps/agent/tests/test_company_status_extraction.py` with positive,
  negative, verification, and entity-without-operation regressions.

## Verification

- Focused tests: `13 passed, 1 warning`.
- Agent full suite: `366 passed, 1 warning in 45.36s` (exit code `0`).
- API `npx jest --runInBand`: `Test Suites: 19 passed, 19 total`; `Tests: 116
  passed, 116 total`; exit code `0`.
- `git diff --check`: exit code `0`; only existing LF/CRLF conversion warnings.
- No paid API, Gemini, database, migration, seed, dependency, or key action.

## Known limitation

Millac's visible text still lacks a validated direct operation/business-type
claim under the conservative rules, so its confirmed ICP fit remains
`NEEDS_EVIDENCE`. This slice intentionally did not loosen those rules.
