# Slice 69 — Bounded verified-only OSM query payload

Status: `PENDING_REVIEW`

## What was done

- Updated `apps/agent/sources/layer_j_osm.py:69-90` with an optional
  `compact` query mode. Verified-only discovery now uses a 15-second Overpass
  timeout, `out tags center`, and a bounded `max(10, min(limit * 2, 80))` cap.
- Wired the mode at `apps/agent/sources/layer_j_osm.py:177` using only the
  existing `verified_only` flag. Default/legacy calls still use the existing
  25-second `out meta center` query shape.
- Added offline regression coverage in
  `apps/agent/tests/test_osm_verified_query_budget.py:4-28` for both the compact
  verified-only payload and unchanged legacy payload.
- No live campaign was rerun, no DB rows were written, and no provider keys or
  paid/Gemini endpoints were used.

## Verification

- Focused test: `2 passed, 1 warning in 0.92s`.
- Agent suite: `427 passed, 1 warning in 45.93s`.
- API suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116 total`.
- `git diff --check`: exit code `0` (only existing LF/CRLF warnings).

## Read-only live probe after the change

One bounded Karachi FMCG `verified_only=true` probe was run without an
organization context, so it could not write to the API/DB. The compact query
reached all three free Overpass endpoints: the primary returned HTTP 502, the
private endpoint returned invalid JSON, and the Asia endpoint returned an
empty result. These outcomes stayed visible in `_source_errors` and
`_source_provenance`; rows discovered: `0`. Paid-provider calls: `0`.

This confirms the mitigation preserves honest failure reporting, but it does
not yet prove live OSM yield. Wikidata remains the available free fallback for
the next approved campaign run.

An additional tiny, read-only mirror check was performed before considering a
new failover endpoint: `overpass.kumi.systems` returned HTML instead of JSON,
`overpass.nchc.org.tw` did not resolve, and `overpass.osm.ch` returned valid
JSON but no Karachi elements. None was added, because adding an unverified or
geographically irrelevant mirror would create false availability.

## What is next

- A future read-only OSM probe may measure whether the compact query improves
  Karachi response rates. Do not rerun the already-bounded production campaign
  without owner approval.
- The real campaign acceptance gap remains: OSM/Wikidata candidates need human
  domain review and the 150-company gold set is still required for precision and
  recall KPIs.

## Known limitations

- This is a request-size/timeout mitigation, not a guarantee that an Overpass
  host will answer. Any provider failure remains visible in source errors and
  provenance.
- No live OSM result improvement is claimed from this offline slice.
