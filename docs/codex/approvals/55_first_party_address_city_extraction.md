# Slice 55 — First-party address-block city extraction

Status: PENDING_REVIEW
Date: 2026-12-12

## What was done

- `apps/agent/tools/page_facts.py:387-413` now extracts a city only when an
  explicit address-block marker (`sector`, `plot`, `road`, `industrial area`,
  and related markers) and Karachi/Lahore/Islamabad occur in the same bounded
  verbatim excerpt. Local relation disconfirmers still reject third-party or
  customer addresses.
- The new address-block evidence is classified as `company.operating_city`
  when its local context explicitly says `factory`, `warehouse`, `branch`,
  `depot`, or `regional office`; otherwise it remains the single-valued
  `company.city`. This prevents a factory Lahore address from conflicting with
  an HQ Karachi claim while preserving E3 matching of both fields.
- Added offline tests in
  `apps/agent/tests/test_shan_address_city_extraction.py:26-60` for Shan's
  `Sector 23 ... Karachi` address, third-party/bare-city rejection, and HQ vs
  factory-city separation.
- The owner-confirmed ICP v3 artifact already has `business_types: []`, the
  tea/spices/beverages/food/biscuits/confectionery/consumer-goods/FMCG
  industries, and the six operational terms. Existing singular/plural
  matching in `eligibility.py` and its offline regression tests were retained.

## Real free-only v3 pilot

Command (elevated only for public website access; no paid providers, no Gemini,
and no DB writes):

```text
.venv\Scripts\python.exe bench/review/run_icp_v3.py
```

Exact final summary:

```text
Fusion Beverages NEEDS_EVIDENCE contacts 0 A5 0 A7 0
National Foods (parked) NEEDS_EVIDENCE contacts 0 A5 0 A7 0
Shan Foods PASS contacts 1 A5 1 A7 0
Tapal Tea PASS contacts 3 A5 1 A7 0
National Foods (live candidate) NEEDS_EVIDENCE contacts 0 A5 0 A7 0
SUMMARY {"batch_seconds": 175.617, "pass": 2, "contacts": 4, "a5": 2, "a7": 0, "ledger": {}}
```

Generated v3 metrics recorded `paid_provider_calls: 0`, `gemini_calls: 0`,
`gemini_daily_cap: 0`, `source_errors: 18`, `rate_limited: 0`, and
`robots_denied: 0`. Shan and Tapal therefore passed company-fit and unlocked
post-gate contact extraction plus A5. A7 had no verifiable mailbox result in
this run. Fusion remained `NEEDS_EVIDENCE` because the fetched first-party
pages did not contain a current explicit operation statement; no operation was
inferred. `www.nationalfoods.com` stayed parked and `nfoods.com` stayed
`NEEDS_EVIDENCE`.

## Verification

Focused tests:

```text
5 passed, 1 warning in 0.62s
```

Full agent suite:

```text
413 passed, 1 warning in 45.27s
```

API suite:

```text
Test Suites: 19 passed, 19 total
Tests:       116 passed, 116 total
Snapshots:   0 total
Time:        17.328 s
Ran all test suites.
```

Diff check:

```text
git diff --check: exit code 0
```

Only existing LF/CRLF conversion warnings were printed by Git; no whitespace
errors were reported.

## Known limitations / next inputs

- This is source extraction, not a claim that every company has a reachable
  operation statement. Unknown operation remains unknown.
- A7 only reports free syntax/MX outcomes and does not prove mailbox ownership.
- The Day 7 benchmark remains `UNVERIFIED` until the owner supplies the
  human-labeled 150-company Karachi FMCG gold set and frozen result rows.
