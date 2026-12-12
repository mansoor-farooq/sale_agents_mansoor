# Slice 49 — Wikidata FMCG filter-before-limit query

Status: PENDING_REVIEW (implemented and live free-source probe complete)

## What was done

- Updated `apps/agent/sources/layer_l_wikidata.py` so the Pakistan query applies the industry clause before `LIMIT`; the former nested subquery limited unrelated companies first and could hide valid FMCG candidates or time out.
- Added offline query-shape regressions in `apps/agent/tests/test_wikidata_query_filters.py`.
- Saved the bounded live probe at `apps/agent/bench/review/2026-12-12_wikidata_fmcg_filter_probe.json`.

## Live probe

The free Wikidata SPARQL query returned 5 source-backed candidates with CC0 provenance:

- Eatara — online food ordering
- Cherish Foods — food manufacturing
- Unilever Pakistan — fast-moving consumer goods
- Millac Foods — food industry
- SadaPure — food industry

All rows retain Wikidata entity URLs and source-record dates. They are discovery candidates only; no official domain was auto-approved and no company-page fact was inferred. `paid_provider_calls=0`, `gemini_calls=0`, and `errors=[]`.

## Exact verification

- Focused query tests: `2 passed, 1 warning`.
- Full agent: `410 passed, 1 warning in 45.45s`.
- API: `19 suites passed, 116 tests passed` (`npx jest --runInBand`).
- `git diff --check`: exit code `0`; only existing LF/CRLF normalization warnings.

## Limits

The five candidates still need domain review and first-party crawl before becoming sales leads. The 150-company human gold labels remain missing, so benchmark precision/recall and the 2pp release gate remain `UNVERIFIED`.
