# Slice 90 — Wire campaign output audit into persisted runs

Status: `PENDING_REVIEW`

## What changed

- `apps/agent/orchestrator/graph.py` adds `campaign_output_audit` immediately
  before `save_result`.
- `apps/agent/orchestrator/nodes.py` adds a bounded, sequential audit stage:
  - derives only existing campaign website/claim/contact source URLs;
  - checks each URL with the existing crawl policy before `scrape_url`;
  - respects robots/rate limiting through the existing scraper;
  - records blocked/error outcomes visibly;
  - keeps only a digest of statuses/counts/source metadata in `stage_results`;
  - never stores fetched page text and never changes lead/domain decisions.
- `apps/agent/orchestrator/state.py` declares the audit artifact in graph state.
- `apps/agent/tests/test_campaign_output_audit_integration.py` adds five offline
  tests for supported evidence, visible blocking, smoke-run skip, URL bounds,
  and graph ordering.
- `docs/codex/TASK.md` and `docs/codex/approvals/INDEX.md` record the slice.

## Safety behavior

- The stage runs for normal persisted campaign dispatches and skips only when
  `skip_db_persist` is explicitly set for a test/smoke run.
- It only re-fetches URLs already present in campaign artifacts or the explicit
  company website; no search query, slug guessing, paid provider, or Gemini path
  is introduced.
- A blocked or failed fetch produces `BLOCKED`/`PARTIAL` stage status and a
  visible `fetch_failures` list. It cannot turn into a successful empty result.
- Only bounded digest metadata is persisted via the existing job stage-results
  path; raw fetched page text is omitted.

## Verification

Focused integration tests:

```
6 passed, 1 warning in 1.87s
```

Agent full suite:

```
464 passed, 1 warning in 49.05s
```

API full suite:

```
Test Suites: 22 passed, 22 total
Tests:       122 passed, 122 total
Snapshots:   0 total
Time:        23.778 s
Ran all test suites.
```

Diff check:

```
git diff --check: exit 0 (only Git's LF/CRLF normalization warnings)
```

Updated local stack smoke check:

```
Web /login: 200
API /api/health: 200
Agent /health: 200
```

## Known limits

- This stage re-validates the campaign's own first-party/source URLs. It does
  not add an independent search provider or auto-approve Review Queue domains.
- No live campaign was run in this slice; tests use mocked pages and policy
  responses. The next real campaign will expose the digest through the existing
  job/campaign evidence path.
- Web typecheck/build were not rerun because no web files changed.
- Existing unrelated deleted directories, `proof/`, and the untracked `.tmp`
  test file were not touched or staged.
