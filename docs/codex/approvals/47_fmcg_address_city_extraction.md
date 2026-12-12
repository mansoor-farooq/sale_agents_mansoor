# Slice 47 — FMCG address city extraction hardening

Status: PENDING_REVIEW (implemented and rerun complete)

## What was done

- Updated `apps/agent/tools/page_facts.py` to recognize a first-party address span across a suite abbreviation such as `Suite No.` while preserving the exact fetched excerpt.
- Added `apps/agent/tests/test_fmcg_address_city_extraction.py` covering the Fusion-style Karachi address and rejecting a third-party customer's head-office location.
- Reran the v3 five-candidate pilot and refreshed the generated artifacts.

## Evidence result

Fusion Beverages now has a verified `company.city=Karachi` claim from the exact `Head Office Suite No. ... Karachi` excerpt. It still remains `NEEDS_EVIDENCE` because no explicit current operation term was observed. Tapal remains `PASS`; National parked and nfoods remain unapproved; Shan still lacks a verified Karachi city claim.

## Verification

- Focused tests: `2 passed, 1 warning`.
- Pilot: 1 `PASS` (Tapal), 3 contacts, 1 A5 fallback route, 0 A7 email checks, paid `0`, Gemini `0`.
- Full verification was completed after the follow-on navigation guard (408 agent tests, 116 API tests, diff-check exit `0`); the later guard rerun supersedes the earlier v3 artifact metrics.

## Limits

No web files changed. Fusion requires explicit operation evidence before post-gate contact extraction. Human gold labels remain required for benchmark precision/recall.
