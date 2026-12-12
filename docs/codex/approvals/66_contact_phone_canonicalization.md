# Slice 66 — Canonical Pakistani phone contact deduplication

Date: 2026-12-12 (Asia/Karachi)
Status: PENDING_REVIEW — implemented and verified offline.

## What changed

`merge_contact_evidence()` now uses the existing deterministic
`normalize_phone()` result for phone merge keys. Local and international
Pakistani spellings of the same number merge into one contact while preserving
the first observed value plus all source URLs and verbatim excerpts. Email and
person merge behavior is unchanged.

New offline regression coverage proves two local/international number pairs
produce exactly two merged contacts and retain both source URLs/excerpts.

## Safety and verification

No live crawl, DB write, migration, seed/gold edit, paid provider/Gemini call,
dependency change, or existing-test edit was made.

```text
Focused: 1 passed, 1 warning in 0.61s
Agent:   425 passed, 1 warning in 45.52s
API:     Test Suites: 19 passed, 19 total
         Tests:       116 passed, 116 total
git diff --check: exit code 0 (LF/CRLF conversion warnings only)
```

This closes the duplicate-format gap observed in the read-only Cherish Foods
crawl; no contact was persisted to the application database.
