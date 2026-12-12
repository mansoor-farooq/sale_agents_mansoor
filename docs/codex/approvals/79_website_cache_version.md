# Slice 79 — Invalidate website cache after evidence extractor change

Status: `PENDING_REVIEW`

## What was done

- Bumped `WebsiteAnalyzerSource`'s website-analysis cache namespace from `v7`
  to `v8` in `apps/agent/sources/layer_g_website.py` after the inline
  first-party decision-maker extractor changed. The existing tenant, mode,
  company, domain, crawl-policy, rate-limit, and provider guards remain
  unchanged.
- Added one offline regression in
  `apps/agent/tests/test_website_cache_version.py` proving contact analysis
  looks up `website_analysis` with a `v8:contacts:...` key and never `v7`.
- No API, schema, DB, user, source/service config, key, dependency, or
  existing test was changed.

## Verification

- Focused Slice 78+79 tests: `4 passed, 1 warning`.
- Full agent: `443 passed, 1 warning in 45.82s`.
- API: `20 suites passed, 119 tests passed`.
- Web typecheck: exit `0`.
- Web build (elevated worker execution): compiled successfully and generated
  `25/25` static pages; existing React hook lint warnings only.
- `git diff --check`: exit `0` with normal LF/CRLF working-copy warnings.

## Live bounded rerun observations

- The owner-approved campaign ID
  `8dc6ff49-a537-40a8-85bc-2f2b09ba3b1e` was reused; no new campaign row was
  created and no protected row was changed. The run stayed free-only with
  OSM/Wikidata enabled, limit `10`, and the confirmed Karachi FMCG v3 policy.
- A fresh Agent process loaded the new code. The rerun completed with visible
  source/network failures; Shan's root scrape failed during that run, so the
  campaign did not persist a named DecisionMaker. This is recorded as a live
  source failure, not converted to an empty-success claim.
- Separately, a fresh direct A3 contact pass against
  `https://www.shanfoods.com/about/` returned the source-backed `Sikander
  Sultan — Chairman` contact with two official page URLs. A5 consumed that
  payload in-memory. No paid provider or Gemini call was made.

## Limitations / next work

- End-to-end DB persistence of the named person remains dependent on a
  successful, policy-allowed live crawl in the campaign run; the direct live
  extractor and offline pipeline are verified, but the latest campaign run's
  Shan fetch failed visibly.
- The 150-company human-labelled Karachi FMCG gold set is still required for
  benchmark precision/recall and release-gate measurements.
