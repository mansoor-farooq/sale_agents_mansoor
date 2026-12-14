# Slice 91 — Campaign audit fetch outcomes

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/orchestrator/nodes.py` now stores every URL outcome in
  `campaign_output_audit.fetch_results` and stores only non-`OK` outcomes in
  `fetch_failures`. This fixes the real-run reporting defect where successful
  pages appeared as failures.
- `apps/agent/tests/test_campaign_output_audit_integration.py` appended an
  offline regression proving an `OK` page is not included in `fetch_failures`.
- `docs/codex/TASK.md` and `docs/codex/approvals/INDEX.md` record this slice.

No claim, contact, lead status, domain decision, database row, key, provider
configuration, migration, seed, or dependency was changed.

## Real campaign evidence

The one owner-approved bounded campaign (`Karachi FMCG`, limit 5, OSM +
Wikidata, confirmed ICP v3) completed with a visible `PARTIAL` outcome:

- Campaign: `81ff0df1-ccba-445e-837a-94e040c982db`
- Saved: 4 companies / 4 leads; 1 `QUALIFIED`, 3 `NEEDS_REVIEW`
- Companies: Shan Food Industries, Cherish Foods, SadaPure, Unilever Pakistan
- Official-domain resolver: 3 `PASS`; Unilever had no domain and remained
  `UNKNOWN`/Review Queue
- Source-backed contacts: 2 Shan contacts; unsourced contacts: 0
- Decision makers: 1 named Shan record (`Sikander Sultan`, `Chairman`)
- Provider status: OSM `ERROR` (Overpass 502 visible), Gemini `BLOCKED`;
  paid provider calls 0, Gemini calls 0
- Evidence persistence warning remained visible: evidence tables unavailable;
  validated claims retained in lead metadata
- Campaign audit stage persisted `PARTIAL`, fetched 10 pages, and reported
  8 claim conflicts and 11 supported claims; the corrected contract now keeps
  successful URL outcomes out of `fetch_failures`.

## Exact verification

- Focused integration: `7 passed, 1 warning in 1.54s`
- Agent: `465 passed, 1 warning in 47.15s`
- API: `Test Suites: 22 passed, 22 total` · `Tests: 122 passed, 122 total`
  · `Ran all test suites.`
- `git diff --check`: exit `0` (only LF/CRLF normalization warnings)
- Local stack health after code reload: Web `200` (`/login`), API `200`
  (`/api/health`), Agent `200` (`/health`).
- Commit/push: `717a100 feat: audit persisted campaign evidence outcomes`
  pushed normally to `origin/claude/project-thread-60fzyz`.

## What is next / limitations

- The run is honest but not an acceptance benchmark: only one bounded run was
  executed, OSM returned a visible 502, and the human-labeled 150-company
  Karachi FMCG gold set is still absent; precision/recall and the 2pp gate
  remain `UNVERIFIED`.
- The existing evidence-table persistence warning needs a separate scoped
  investigation; this slice deliberately did not change persistence or schema.
- No web files changed, so web typecheck/build were not rerun for this agent/API
  only slice.
