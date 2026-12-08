# Phase 2 implementation ledger

Plan: docs/research-roadmap/UPGRADE_PLAN_2026-12-08.md, section 10, Phase 2.
User authorization: fix the run-outcome conflict and start Phase 2 (2026-12-08).

## Scope of this first slice

1. Restore the offline health test's successful-search fixture without editing existing tests or weakening the total-search-outage rule.
2. Add typed source/claim records and evidence/freshness validation with offline negative-path tests.
3. Add a pure, versioned ICP eligibility function (PASS/FAIL/UNKNOWN; reject before ranking).
4. Feed website claims into a shadow decision during A8 scoring and retain the audit in the existing scoringBreakdown JSON.
5. Run agent/API suites, inspect the incremental diff, and obtain a focused independent review.

## Rulings

- The user's new instruction supersedes the previous two-file-only TASK.md scope for Phase 2 and the requested conflict fix. Preserve all unrelated work, existing test bodies, assertions, line endings, and git history. No commits, reset, stash, branch switches, dependencies, provider calls, seeds or migrations.
- The health test describes a happy path but inherited an outage because global isolation clears provider keys. Append a module-local responding-empty-search fixture; keep production failure semantics and every existing assertion intact. Cost if wrong: a health test might miss a search adapter regression; the adapter/outage tests in test_honest_failures.py remain unmocked.
- Deliver the initial evidence/eligibility slice in SHADOW mode only. It compares decisions and cannot mark a lead accepted or change approval/export behavior. No schema deployment is implied. Cost if wrong: production filtering remains on the prior rules until the remaining Phase 2 work is delivered.
- Missing ICP, role policy, exclusions or source dates stay UNKNOWN. User clarification is pending. No guessed targeting defaults.

## Pre-flight interfaces

- Website source -> claims: existing page_facts values are proposals, not verified facts. Validate against the actual fetched page and its company host; JSON-LD/link/meta proposals without matching visible evidence remain unverified in this slice.
- Claim validator -> eligibility: only same-tenant, same-subject, current, supported claims may satisfy a rule; inference/prediction cannot qualify.
- Eligibility -> scorer/storage: shadow decisions are namespaced; preserve the old score/status and existing JSON keys. Normalized storage, API enforcement and UI work remain explicitly pending.

## Progress

- Conflict RED: test_build_agent_graph_happy_path failed with FAILED vs COMPLETED under the new rule; reproduced on 2026-12-08.
- Existing test bodies: preserved; responding-empty search fixture appended to test_health.py.


## Continuation: shadow integration (2026-12-08)

- Reproduced the starting failures: `6 failed, 39 passed, 2 warnings`. Five missing integration paths and the explicitly authorized missing `source_url` fixture argument accounted for all six.
- Added `build_page_evidence` in `tools/claims.py`: validate each mapped crawler proposal against its fetched page text, URL, attributed host and fetch timestamp; retain quoted claims and source hashes/metadata, excluding full page text. Malformed dates and mismatched source URLs produce audit issues instead of invented values.
- Wired `sources/layer_g_website.py` to emit `evidence_sources`, `evidence_claims` and `evidence_issues`. The v5 website cache includes tenant and company identity and retains the original claim timestamps on cache hits.
- Added `tools/evidence_shadow.py`: parse/scoped claim records, retain unverified/stale records for audit, drop foreign/malformed records with issues, and omit raw page text from source metadata. A8 attaches `metadata.evidenceShadow` without changing legacy scores, categories, statuses or review reasons.
- `tools/db.py` copies the existing score JSON and adds `_evidenceShadow`; SQL parameters are tested through an offline cursor. No database was contacted for this verification.
- Corrected only the authorized integration fixture's required `source_url` argument; all prior assertions remain intact. Appended nine test cases for wrong-page attribution, unsupported metadata, missing dates, company-scoped cached evidence, malformed bundles, raw-text exclusion and stale/unverified audit retention.
- Policy clarification: the upgrade plan section 8 contains approved pilot values. This slice does not yet load them from a versioned `SavedIcp`, translate operational-fit terms, or check exclusion lists. The shadow adapter therefore uses an explicitly unconfirmed policy and unchecked exclusions, rather than deriving requirements from search filters. Such decisions remain `NEEDS_EVIDENCE` in the integrated path.

### Agent full suite

Command: `.venv\Scripts\python.exe -m pytest -q` in `apps/agent`, exit 0.
Exact last lines:

```text
-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
185 passed, 1 warning in 41.24s
```

The warning is `PytestCacheWarning`: Windows denied writing `.pytest_cache/v/cache/nodeids`. The claim/eligibility focused run also passed: `54 passed, 1 warning in 1.15s`.

### API full suite

Requested command: `npx jest` in `apps/api`, exit 1 before tests ran (`Test Suites: 0 of 18 total`, `Tests: 0 total`, `Error: spawn EPERM`). Exact final stack line:

```text
    at #createParallelTestRun (E:\sale_agents\node_modules\.pnpm\jest-runner@29.7.0\node_modules\jest-runner\build\index.js:123:20)
```

Retried the same full suite without worker spawning: `npx jest --runInBand`, exit 0. Exact last lines:

```text
Test Suites: 18 passed, 18 total
Tests:       88 passed, 88 total
Snapshots:   0 total
Time:        17.535 s, estimated 32 s
Ran all test suites.
```

### Remaining work / limits

- Phase 2 is not complete. Normalized evidence/decision tables, versioned ICP wiring, suppression integration, production enforcement, approve/export rechecks and UI labels remain pending.
- Shadow mode is fixed in this slice; no production enforcement switch was enabled. Claims are only quotation/host support, not independent truth verification or person-contact permission.
- No commits, branch operations, file deletion/renaming, dependencies, paid providers, seeds/migrations, deployment, live database verification or browser testing. Existing Phase 0/1 changes and pre-existing line endings were preserved.
- Incremental diff inspected against a per-file start-of-turn snapshot; tracked touched files pass `git diff --check`. Independent Claude review remains pending as described in `AGENTS.md`.
