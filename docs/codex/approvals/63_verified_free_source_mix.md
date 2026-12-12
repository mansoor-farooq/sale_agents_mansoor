# Slice 63 — Verified free-source mix and official-domain prioritization

Date: 2026-12-12 (Asia/Karachi)
Status: PENDING_REVIEW — implemented and offline-verified; no live campaign rerun.

## What changed

- `apps/agent/sources/waterfall.py`: verified-only campaigns now continue to
  run explicitly selected OSM and Wikidata sources even when OSM has already
  filled the requested limit. Results are deduplicated and candidates with a
  source-provided website/domain are ranked before domainless map records.
- `apps/agent/tests/test_verified_free_source_mix.py`: two new offline tests
  prove both-source execution/official-site priority and preservation of the
  legacy short-circuit path.
- `docs/codex/TASK.md` and `docs/codex/approvals/INDEX.md` record the scope and
  evidence.

## Safety

No live campaign was rerun, and the single failed-acceptance campaign remains
untouched. No database writes, migrations, seeds, dependency changes, paid
provider calls, Gemini calls, key access, file deletion, or existing-test edits
were made in this slice.

## Verification

Focused test:

```text
2 passed, 1 warning in 0.96s
```

Full agent suite:

```text
424 passed, 1 warning in 46.76s
```

API suite:

```text
Test Suites: 19 passed, 19 total
Tests:       116 passed, 116 total
Snapshots:   0 total
Ran all test suites.
```

`git diff --check`: exit code 0; only existing LF/CRLF conversion warnings.

## Remaining dependency

The fix needs one future owner-approved live rerun to measure whether Wikidata
official websites now reach the campaign and unlock domain review/contact
extraction. The previous one-campaign boundary was respected, so this slice
does not claim live acceptance.
