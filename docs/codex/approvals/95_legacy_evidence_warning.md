# Slice 95 — Make legacy evidence fallback actionable

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/tools/db.py` now reports the exact missing migration
  `0012_claims_evidence` and states that validated claims remain in lead
  metadata. The fallback behavior itself is unchanged.
- `apps/agent/tests/test_legacy_schema_evidence_fallback.py` appended offline
  assertions for both the migration identifier and retained-metadata wording.
- `docs/codex/TASK.md` and the approval index record the scope.

No migration, seed, reset, DB row, schema, key, dependency, provider call, or
claim/lead decision changed.

## Exact verification

- Focused fallback test: `1 passed, 1 warning in 0.62s`
- Agent: `469 passed, 1 warning in 46.40s`
- API: `Test Suites: 22 passed, 22 total` · `Tests: 122 passed, 122 total` ·
  `Ran all test suites.`
- `git diff --check`: exit `0` (LF/CRLF normalization warnings only)

## Remaining deployment dependency

Migration `0012_claims_evidence` still needs to be applied by an authorized
operator in the intended environment. Until then the warning remains visible
and normalized Claim/SourceDocument persistence remains unavailable.
