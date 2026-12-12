# Slice 56 — Source-backed company-email MX verification

Status: PENDING_REVIEW
Date: 2026-12-12

## What was done

- `apps/agent/agents/a7_verification.py` now performs a second, company-route
  pass after decision-maker verification. It considers only unique website
  contacts with a non-empty first-party `source_url` and non-empty verbatim
  `excerpts` list.
- A company email already verified for a named decision maker is skipped, so
  legacy decision-maker result counts and duplicate behavior stay unchanged.
- The pass calls the existing `verify_email` contract with `allow_paid=False`
  in free-only mode. It records `company_email_verifications`, provenance, and
  the honest syntax/MX status without claiming mailbox ownership.
- Added three offline tests in
  `apps/agent/tests/test_a7_company_email_verification.py`: unique company
  email, duplicate DM/company email suppression, and unsourced-contact
  rejection.

## Verification

Focused integration tests:

```text
10 passed, 1 warning in 2.10s
```

Full agent suite:

```text
416 passed, 1 warning in 45.48s
```

API suite:

```text
Test Suites: 19 passed, 19 total
Tests:       116 passed, 116 total
Snapshots:   0 total
Time:        18.081 s
Ran all test suites.
```

Diff check:

```text
git diff --check: exit code 0
```

## Same v3 free-only pilot

The rerun used `bench/review/run_icp_v3.py` against the same five candidates;
no DB writes, paid provider calls, or Gemini calls were made.

```text
Fusion Beverages NEEDS_EVIDENCE contacts 0 A5 0 A7 0
National Foods (parked) NEEDS_EVIDENCE contacts 0 A5 0 A7 0
Shan Foods PASS contacts 1 A5 1 A7 0
Tapal Tea PASS contacts 3 A5 1 A7 0
National Foods (live candidate) NEEDS_EVIDENCE contacts 0 A5 0 A7 0
SUMMARY {"batch_seconds": 124.221, "pass": 2, "contacts": 4, "a5": 2, "a7": 0, "ledger": {}}
```

The live pages exposed phones and named contacts but no source-backed email
contact in this run, so A7 correctly checked zero emails; the new company-email
branch was exercised offline. Generated metrics still show
`paid_provider_calls: 0`, `gemini_calls: 0`, and `gemini_daily_cap: 0`.
Fusion remains `NEEDS_EVIDENCE` because no explicit current operation statement
was observed. National's parked record and the blocked/unknown `nfoods.com`
candidate remain honest.

## Known limitations

- MX `LIKELY_VALID` is only domain-level evidence; it is not mailbox or person
  verification.
- Real A7 yield depends on an official page publishing a source-backed email.
- The benchmark precision/recall/release gate remains `UNVERIFIED` until the
  owner supplies the human-labeled 150-company Karachi FMCG gold set and frozen
  result rows.
