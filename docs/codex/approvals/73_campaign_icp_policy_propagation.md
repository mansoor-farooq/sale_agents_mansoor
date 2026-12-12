# Slice 73 — Campaign ICP policy propagation

Status: `PENDING_REVIEW`

## What was done

- Added `icp_policy: dict[str, Any] | None` to
  `apps/agent/orchestrator/state.py` so the LangGraph state schema preserves
  the API-dispatched owner-confirmed policy between discovery, research,
  company-fit, contact, and scoring stages.
- Added `apps/agent/tests/test_campaign_icp_policy_propagation.py` with two
  offline tests: state-schema/type validation and confirmed-policy consumption
  by the company-fit gate using source-backed observed claims.
- No existing test was edited; no DB schema, seed, user, organization, SavedIcp,
  SourceConfig, or ServiceConfig row was changed by the code slice.

## Verification

- Focused agent test: `2 passed, 1 warning`.
- Full agent: `.venv\Scripts\python.exe -m pytest -q` → `431 passed, 1 warning
  in 45.39s` (exit code 0).
- Full API: `npx jest --runInBand` → `Test Suites: 20 passed, 20 total`; `Tests:
  119 passed, 119 total` (exit code 0).
- Web typecheck: `pnpm --filter @infa/web typecheck` → `tsc --noEmit`, exit
  code 0.
- Web build: `pnpm --filter @infa/web build` → compiled successfully and
  generated `25/25` static pages, exit code 0. Existing React hook warnings
  remain non-blocking.
- `git diff --check` → exit code 0. Git emitted only the existing LF→CRLF
  working-copy warnings for `docs/codex/TASK.md` and
  `docs/codex/approvals/INDEX.md`; no whitespace errors were reported.

## Operational evidence

- The earlier owner-approved campaign id
  `8dc6ff49-a537-40a8-85bc-2f2b09ba3b1e` stored the confirmed Karachi FMCG v3
  policy and saved 5 real Wikidata companies plus 5 `NEEDS_REVIEW` leads. Its
  first run had 0 qualified because the missing state field caused an honest
  `UNCONFIRMED` gate; no contacts or decision makers were fabricated.
- After the fix, a same-id re-dispatch (no second campaign row) was attempted.
  It failed visibly at discovery because OSM and Wikidata were unreachable from
  the local runtime. The run ledger showed source connection errors; no paid
  provider or Gemini call occurred. Post-fix live PASS/contact yield is therefore
  `UNVERIFIED` until free-source connectivity is restored.

## Next

- Restore/verify network reachability for OSM and Wikidata, then run one bounded
  post-fix campaign execution and inspect company-fit PASS/UNKNOWN, official
  domain review, source-backed contacts, A5 decision makers, and free MX status.
- Keep private/non-public owner details empty; only first-party public evidence
  may populate a person or contact.
- The 150-company human-labeled Karachi FMCG gold set is still required for
  benchmark precision/recall and the 2pp release gate.
