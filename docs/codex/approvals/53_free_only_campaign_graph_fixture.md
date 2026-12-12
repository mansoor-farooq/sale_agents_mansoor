# Slice 53 — Free-only campaign graph integration fixture

Status: `PENDING_REVIEW` (continuous mode)

## What was done

- Added/verified the offline graph fixture in
  `apps/agent/tests/test_free_only_campaign_graph.py`.
- The fixture covers OSM + Wikidata discovery, A2 domain resolution, A3
  company-fit/contact evidence, A5 decision-maker extraction, A7 free DNS/MX,
  and A8 shadow validation.
- HTTP, quota, database, crawler, source, and Gemini boundaries are mocked.
- Assertions prove source URLs/excerpts are present, crawl remains on-host,
  boundary paths are not fetched, MX stays `LIKELY_VALID`, blocked Gemini is
  visible as `PENDING_VALIDATION`, and paid-provider calls remain zero.
- No production wiring change, schema change, seed, or existing-test edit was
  required.

## Verification

- Focused test: `1 passed, 1 warning in 1.38s`
  (`pytest -q tests/test_free_only_campaign_graph.py`)
- Agent full suite: `410 passed, 1 warning in 45.55s`
- API full suite: `19 suites passed; 116 tests passed` (Jest reported 17.622s)
- `git diff --check`: exit code `0`

## What is next

- Continue to the offline frozen-cohort benchmark input slice.
- Human labels remain mandatory for real precision/recall and release-gate
  claims.

## Known limitations

- This is an offline fixture; it proves wiring and fail-closed behavior, not
  live source coverage.
- Gemini was mocked/blocked; no live Gemini request was made.
