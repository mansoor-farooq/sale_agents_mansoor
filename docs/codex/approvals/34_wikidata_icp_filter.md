# 34 — ICP-aware Wikidata industry filtering

**Status:** PENDING_REVIEW — implemented; independent reviewer has not issued a
separate PASS.

## What was done

- `apps/agent/sources/layer_l_wikidata.py` now accepts optional `industry`,
  `industry_terms`, or `industries` query values and normalizes them into safe
  SPARQL `CONTAINS` literals.
- With no terms, the existing country-only query remains unchanged in meaning
  and keeps the optional industry binding.
- With terms, only Wikidata records whose structured industry label contains one
  of the requested terms are candidates. The requested terms are query
  controls, not company facts; returned facts still come only from Wikidata
  bindings.
- Normalized industry terms are included in the org-scoped cache key, preventing
  one ICP's result set from poisoning another.
- Appended two mocked-HTTP regressions to
  `apps/agent/tests/test_public_source_provenance.py`.
- Follow-up wiring audit found that the campaign UI sends a comma-separated
  `industry` string. The normalizer now splits that string safely and falls
  back to confirmed `icp_policy.industries` when the direct field is absent;
  `None`/non-string values are ignored instead of becoming fake terms.
- Added the campaign-string/ICP-fallback regression to the same test file.

## Verification

- Focused public-source tests: `16 passed, 1 warning in 1.06s` (exit 0).
- Agent full suite: `384 passed, 1 warning in 45.87s` (exit 0).
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116
  total` (exit 0).
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.
- No web files changed in this slice, so web typecheck/build were not rerun.

## Real free-source smoke attempt

- The ICP-aware Pakistan query was attempted with terms `food`, `beverage`,
  `consumer goods`, `dairy`, `tea`, and `spices`, limit `100`.
- The public endpoint ended in a visible `httpx.ReadTimeout`; no review file
  was written from this failed run and no empty success was claimed.
- A second `limit=20` retry with only `food` and `beverage` terms also ended in
  the same visible `httpx.ReadTimeout`.
- The earlier country-only artifact remains the only real Wikidata export:
  `apps/agent/bench/review/2026-12-12_wikidata_candidates.json`.

## Known limitations

- Wikidata does not reliably provide Karachi/branch city data; missing city
  remains empty and still requires first-party evidence or human review.
- OSM Karachi probe remains unavailable because both current public endpoints
  failed; its evidence is recorded in approval log 33.
- No paid provider, Gemini, database write, migration, seed, or key access was
  used.
