# Slice 74 — Direct transport for free public sources

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/tools/scraper.py` now creates public-page clients with
  `trust_env=False`, while existing crawl policy, robots, redirect, SSRF, rate
  limits, and cache controls remain in force.
- `apps/agent/sources/layer_j_osm.py` applies the same direct transport to
  Nominatim and Overpass.
- `apps/agent/sources/layer_l_wikidata.py` applies it to the Wikidata SPARQL
  client.
- Added three offline tests in `test_direct_free_transport.py`; no live HTTP
  was used by the tests and no paid provider was touched.

## Verification

- Focused agent: `3 passed, 1 warning`.
- Full agent: `434 passed, 1 warning in 61.53s`.
- API: `20 suites passed, 119 tests passed`.
- Web typecheck: exit `0`.
- Web build: compiled successfully, `25/25` static pages; existing hook lint
  warnings only.
- `git diff --check`: exit `0` with only LF/CRLF working-copy warnings.

## Live evidence

- Direct transport probes returned Wikidata SPARQL `200`, Overpass `200`, and
  first-party corporate pages `200`; the inherited dead proxy had returned
  connection refused.
- This enabled the bounded campaign to reach free public sources. No paid or
  Gemini call was made.
