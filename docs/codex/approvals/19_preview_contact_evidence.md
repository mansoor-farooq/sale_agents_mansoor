# Slice 19 — Website preview contact excerpt hard gate

Status: `PENDING_REVIEW`

## What was done

- Appended Slice 8 to `docs/codex/TASK.md` with the bounded file allow-list.
- Updated `apps/agent/main.py` in `preview_website` to build preview contacts
  from `extract_contact_evidence` and `merge_contact_evidence`, so fetched
  email/phone rows require a non-empty verbatim excerpt, source URL, and
  observed timestamp. Duplicate normalized values retain all `source_urls`.
- Added a narrowly scoped legacy test-double compatibility branch marked
  `LEGACY_UNVERIFIED`; it is reachable only when a supplied `ScrapedPage` has
  no raw HTML/text and no retrieval timestamp. Real crawler pages use the
  evidence-first gate.
- Added `apps/agent/tests/test_preview_contact_evidence.py` with two offline
  regressions: verified contact metadata plus duplicate source URL merging,
  and dropping a legacy contact claim without a fetched source document.

## Verification

- Focused preview/evidence tests: `6 passed, 1 warning in 1.66s` (the focused
  preview plus existing dedup regressions).
- Agent full suite: `363 passed, 1 warning in 45.87s` (exit code `0`).
- API `npx jest --runInBand`: `Test Suites: 19 passed, 19 total`; `Tests: 116
  passed, 116 total`; exit code `0`.
- `git diff --check`: exit code `0`; only existing LF/CRLF conversion warnings.
- Bounded live ABL preview after the patch: `status=PARTIAL`,
  `NETWORK_ERROR`, `contact_count=0`, `paidApiCalls=0`. No database write,
  paid provider, or Gemini call was made. The network failure means live
  post-fix contact yield could not be re-observed in this environment.

## What is next / open dependencies

- Continue only with safe offline slices; keep this record `PENDING_REVIEW`.
- The 150-company Karachi FMCG human gold set and frozen result rows are still
  required for measured benchmark precision, recall, and the 2pp release gate.

## Known limitation

The compatibility branch preserves an old in-memory test double that supplies
claims without a fetched document, but returns only a metadata-only
`unverified_legacy` row marked `LEGACY_UNVERIFIED` (no email/phone value or
excerpt is exported). Production crawler pages always receive raw content and
`observed_at`, so they cannot use this branch; unsourced fetched contacts are
dropped.
