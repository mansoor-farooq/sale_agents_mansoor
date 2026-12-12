# 32 — Source-backed human-review cohort exporter

**Status:** PENDING_REVIEW — implemented; independent reviewer has not issued a
separate PASS.

## What was done

- Added `apps/agent/bench/review_cohort.py` with an explicit-input CLI and
  reusable `build_review_rows()` / `write_review_rows()` helpers.
- The exporter accepts only source-provided records from OSM, Wikidata,
  chambers, FBR registries, or SECP; requires an explicit source URL and
  validates the source/provenance match.
- An explicit website URL is the only basis for a normalized domain. A domain
  without a website, a mismatch, malformed provenance, unsupported source, or
  missing company name fails visibly; no slug/domain guessing occurs.
- Rows are deduplicated by `(source_url, normalized_domain)`, limited
  deterministically (maximum 150), and marked `PENDING_HUMAN_REVIEW` with all
  label fields blank. `retrieved_at`, `source_record_date`, license, and parser
  metadata are preserved.
- Candidate-ready provenance is enforced: only `OK`, `ATL_IMPORT`, and
  `INDICATOR_ONLY` records enter the review queue; explicit error or blocked
  source records fail visibly instead of being presented as review candidates.
- Output is allowed only to an explicit `.csv` or `.json` review path; writing
  `seeds.csv` or `gold.csv` is rejected.
- Added `apps/agent/tests/test_review_cohort.py` with 12 fully offline tests.

## Verification

- Focused: `12 passed, 1 warning in 0.64s` (exit 0).
- Agent full suite: `385 passed, 1 warning in 46.09s` (exit 0).
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116
  total` (exit 0).
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.
- No web files changed in this slice, so web typecheck/build were not rerun.

## Real free-source smoke output

- Bounded Wikidata fetch (`limit=100`) returned `source rows: 100` and the
  exporter wrote `review rows: 100` to
  `apps/agent/bench/review/2026-12-12_wikidata_candidates.json`.
- All 100 rows are `LAYER_L_WIKIDATA` and `PENDING_HUMAN_REVIEW`; all have an
  explicit Wikidata source URL, explicit website candidate, provenance dates,
  and blank label fields.
- Validation of the artifact found `invalid_rows=0`, `unique_domains=100`,
  `missing_industry=37`, and `missing_city=100`. Missing fields remain empty;
  they were not inferred from the Pakistan query filter.
- The run reported a visible Redis rate-limiter-unavailable debug event and used
  the source's existing fallback behavior. No paid provider or Gemini call was
  made.
- A combined real review cohort is available at
  `apps/agent/bench/review/2026-12-12_karachi_review_cohort.json`: 150 rows
  (100 Wikidata + 50 OSM), 150 pending rows, 0 filled labels, 148 unique source
  URLs, 29 rows with source-supplied city, 113 with source-supplied industry,
  and 101 with an explicit website. These are review candidates only, not gold
  labels.

## What is next / limitations

- This exporter creates a review queue only; it does not decide official-domain
  truth and does not populate benchmark gold labels.
- Owner/reviewer must supply and label 150 real Karachi FMCG candidates before
  benchmark precision/recall and the 2pp release gate can become measured.
- No paid provider, Gemini, database write, migration, seed, or key access was
  used.
