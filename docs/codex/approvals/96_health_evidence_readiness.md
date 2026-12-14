# Slice 96 — Expose evidence persistence readiness in API health

Status: `PENDING_REVIEW`

## What was done

- `apps/api/src/health/health.controller.ts` keeps existing `status`, `service`,
  `database`, and `timestamp` fields, and adds read-only
  `evidencePersistence`: `ready`, `legacy_fallback`, or `unknown`.
- When normalized tables are missing or the schema check cannot run, the
  response includes `evidenceMigration: 0012_claims_evidence`. HTTP traffic is
  not blocked and no migration is applied automatically.
- `apps/api/src/health/health.controller.spec.ts` adds offline tests for all
  three states.

## Verification

- Focused health test: `3 passed`
- API: `Test Suites: 23 passed, 23 total` · `Tests: 125 passed, 125 total` ·
  `Ran all test suites.`
- Agent: `469 passed, 1 warning in 47.08s`
- `git diff --check`: exit `0` (LF/CRLF normalization warning only)
- Live `GET http://localhost:3001/api/health`: `status=ok`, `database=up`,
  `evidencePersistence=legacy_fallback`, `evidenceMigration=0012_claims_evidence`.

## Safety / remaining dependency

No migration, seed, reset, DB row, schema, key, dependency, paid provider, or
Gemini call was made. The local database should currently report
`legacy_fallback` until an authorized operator applies migration
`0012_claims_evidence`.
