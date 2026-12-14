# Slice 89 — Campaign output evidence audit

Status: `PENDING_REVIEW`

## What changed

- Added `apps/agent/bench/campaign_output_audit.py`.
  - Read-only `audit_campaign_result(result, pages, now=...)` API.
  - Exact case-insensitive excerpt/value checks against caller-supplied fresh
    page text or HTML.
  - Company-host alignment check; foreign-host claims remain `UNVERIFIED`.
  - Explicit `SUPPORTED`, `CONFLICT`, `MISSING`, `STALE`, and `UNVERIFIED`
    claim statuses.
  - Same-field distinct fresh values become `CONFLICT`.
  - Contact deduplication preserves all source URLs and reports unsourced rows.
  - Paid-provider and Gemini counters are reported from the campaign ledger;
    this helper performs no network, DB, provider, or Gemini call.
- Added `apps/agent/tests/test_campaign_output_audit.py` with six offline tests.
- Added Slice 89 to `docs/codex/TASK.md` and this register/index entry.

Changed/new files are limited to the five files listed in the Slice 89 task:
`TASK.md`, `campaign_output_audit.py`, `test_campaign_output_audit.py`,
`INDEX.md`, and this approval log. No existing test file was edited.

## Fresh public-source cross-check of the last real campaign

This is an evidence audit, not a domain approval. The app result remains
unchanged and all unresolved domains remain Review Queue / `UNKNOWN`.

- Fusion Beverages: the first-party homepage visibly states it is a beverage,
  exposes Karachi head-office address, UAN, and two company emails. The prior
  campaign row had Karachi + beverage but no persisted contacts because domain
  status was `UNKNOWN`; this is a reproducible crawl/approval gap, not permission
  to bypass the domain gate.
- Shan Foods: the first-party About page visibly states production, packaging,
  distribution, food products, and Karachi address/phone. The campaign had one
  phone and a fallback route; named-person extraction remains unverified.
- Tapal Tea: the first-party About page visibly states tea, exports, a Karachi
  head office, a Lahore factory, and phone numbers. The campaign had tea,
  operating-city Lahore, export/packaging/production claims, and a fallback
  route; no auto-approval is inferred.
- National Foods: the live `nfoods.com` manufacturing page visibly states
  Karachi Port Qasim manufacturing/production and lists Karachi contact details.
  The parked `nationalfoods.com` row remains parked/unknown; the live candidate
  was blocked before crawl, so no facts are copied into that row.

## Verification

Focused test:

```
6 passed, 1 warning in 0.99s
```

Agent suite:

```
458 passed, 1 warning in 49.56s
```

API suite:

```
Test Suites: 22 passed, 22 total
Tests:       122 passed, 122 total
Snapshots:   0 total
Time:        26.874 s
Ran all test suites.

Diff check:

```
git diff --check: exit 0 (only Git's LF/CRLF normalization warnings)
```
```

## Known limits / next step

- The helper is intentionally a deterministic core and is not yet invoked by
  the live campaign dispatcher. A follow-on slice should call it after a real
  campaign has supplied policy-compliant fresh pages, then persist only the
  audit metadata (never raw page text) and keep domain approval/review status
  unchanged.
- This does not turn the empty human-gold benchmark into measured precision or
  recall; the Day 7 release gate remains `UNVERIFIED`.
- No live paid provider or Gemini call was made. No database mutation,
  migration, seed, or key access was performed.
