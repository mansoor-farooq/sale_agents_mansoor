# Slice 48 — Navigation operation-claim guard

Status: PENDING_REVIEW (implemented and verified)

## What was done

- Hardened `apps/agent/tools/page_facts.py` so operational nouns are accepted only when a bounded excerpt contains an explicit first-party subject (`we`/`our`) or a nearby attributed company subject plus an operation context.
- Added `apps/agent/tests/test_navigation_operation_claim_guard.py`.
- A menu item such as `Manufacturing Facilities` no longer becomes `company.operation`; positive `production`, `packaging`, and `distribution` statements remain verified.
- Reran the five-candidate v3 free-only pilot and refreshed its inspection/results/benchmark artifacts.

## Pilot outcome

- Fusion Beverages: `NEEDS_EVIDENCE`; E3 Karachi and E4 beverage pass, but E1/E6 operation evidence is absent.
- National Foods parked domain: remains parked and has no inferred facts.
- Shan Foods: `NEEDS_EVIDENCE`; E1/E4/E6 pass, E3 city evidence absent.
- Tapal Tea: `PASS`; 3 unique source-backed phones, one A5 fallback route, no email for A7 MX checking.
- `nfoods.com`: `NEEDS_EVIDENCE`; the suspect navigation-only manufacturing claim is no longer accepted, and the separate preflight remains visibly blocked/unknown.

Run metrics: `paid_provider_calls=0`, `gemini_calls=0`, batch `123.156s`, `source_errors=18`, `rate_limited=0`, `robots_denied=0`, `blocked=1`; all source failures remain visible in the JSON artifact.

## Exact verification

- Focused guard + explicit FMCG tests: `7 passed, 1 warning`.
- Full agent: `408 passed, 1 warning in 45.41s`.
- API: `19 suites passed, 116 tests passed` (`npx jest --runInBand`).
- `git diff --check`: exit code `0`; only existing LF/CRLF normalization warnings.
- Benchmark release gate: `UNVERIFIED` because seeds/gold contain zero human-labeled rows.

## Limits

No web files changed, so web typecheck/build were not rerun. Fusion still needs an explicit first-party operation statement before contacts can be released by the company-fit gate. The 150-company human gold set remains the required input for measured precision/recall.
