# Slice 46 — Karachi FMCG ICP v3 and noun-form matching

Status: PENDING_REVIEW (implemented and rerun complete)

## What was done

- Added `_simple_term_key` comparison in `apps/agent/tools/eligibility.py`. Simple single-word singular/plural forms compare canonically for industry and operation matching; the original claim value, excerpt, basis, provenance, and verification status are unchanged.
- Added offline regressions in `apps/agent/tests/test_icp_plural_matching.py` covering beverage/beverages, spice/spices, export/exports, and packaging forms.
- Added owner-confirmed policy artifact `apps/agent/bench/review/2026-12-12_karachi_fmcg_icp_v3.json` with `business_types: []`, operational terms, target services, empty exclusion lists, and no employee constraint.
- Added free-only runner `apps/agent/bench/review/run_icp_v3.py` and generated page inspection, campaign results, frozen benchmark run, and report artifacts.

## Five-site live result (robots-respecting, no DB writes)

| Candidate | Result | Contact extraction | A5 | A7 |
|---|---|---:|---:|---:|
| Fusion Beverages | NEEDS_EVIDENCE (E3 city, E1 operation, E6 operation missing) | 0 | 0 | 0 |
| National Foods (`www.nationalfoods.com`) | NEEDS_EVIDENCE; parked record retained honestly | 0 | 0 | 0 |
| Shan Foods | NEEDS_EVIDENCE (E3 city missing) | 0 | 0 | 0 |
| Tapal Tea | PASS | 3 unique source-backed phones | 1 fallback route | 0 emails checked |
| National Foods (`www.nfoods.com`) | NEEDS_EVIDENCE (city/industry/operation evidence missing in this crawl) | 0 | 0 | 0 |

Tapal's three contacts retain source URLs and verbatim excerpts; no named decision-maker was fabricated. A5 produced one official fallback route, not a named person. A7 had no email to check, so zero free MX checks were required.

The run recorded `paid_provider_calls=0`, `gemini_calls=0`, `source_errors=17`, `rate_limited=0`, `robots_denied=0`, and `blocked=1`. The parked National domain was never treated as a live company domain. A separate robots-respecting preflight for `nfoods.com` returned HTTP `403` / visible `BLOCKED`, so it was retained as an unapproved candidate with no inferred facts.

## Exact verification

- Focused plural tests: `2 passed, 1 warning`.
- Full agent: `404 passed, 1 warning in 45.41s`.
- API: `19 suites passed, 116 tests passed` (`npx jest --runInBand`).
- `git diff --check`: exit code `0`; only existing LF/CRLF normalization warnings were emitted.
- Benchmark runner: release gate `UNVERIFIED` because the human-labeled 150-company gold set remains empty; no synthetic labels were added.

## Open limits

Fusion and Shan remain review candidates until first-party Karachi and operation/city evidence is observed. The benchmark precision/recall and 2pp release gate remain unverified without owner-supplied human labels. Web typecheck/build were not rerun because this slice changed no web files.
