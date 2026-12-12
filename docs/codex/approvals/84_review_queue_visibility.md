# Slice 84 — Keep pending-review leads out of the sales list

Status: `PENDING_REVIEW`

## What changed

- `LeadsService.buildWhereClause` now excludes `LeadStatus.NEEDS_REVIEW` when
  the caller does not provide a status filter.
- An explicit `status=NEEDS_REVIEW` request remains unchanged for the Review
  Queue, including tenant and role isolation.
- Added two offline API tests covering default exclusion and explicit inclusion.

## Verification

- Focused API test: `2 passed`.
- Agent: `448 passed, 1 warning in 66.21s`.
- API: `21 suites passed, 121 tests passed` via `npx jest --runInBand`.
- Web typecheck: exit code `0` (`tsc --noEmit`).
- Web build: successful elevated run; `25/25` static pages generated. Existing
  React hook warnings remain non-blocking.
- `git diff --check`: exit code `0` (normal line-ending warning only).
- Runtime after restart: API `200`, Agent `200`, Web `/login` `200`.

## Safety

This is a read-path filter only: no rows, schema, migrations, seeds, provider
calls, or keys are changed. Existing tests are untouched.
