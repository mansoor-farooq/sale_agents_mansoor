# 35 — Org-scoped OSM Asia endpoint failover

**Status:** PENDING_REVIEW — implemented; independent reviewer has not issued a
separate PASS.

## What was done

- Added `OVERPASS_ASIA_URL` and an extended endpoint tuple in
  `apps/agent/sources/layer_j_osm.py`.
- Org-scoped campaign queries (`org_id`) or an explicit
  `enable_extended_overpass_failover=True` now try the Asia endpoint after the
  existing two endpoints fail.
- Unscoped legacy/direct calls retain the original two-endpoint behavior, so
  existing tests and callers are not changed.
- Existing User-Agent, rate-limit, cache, ODbL attribution, and visible error /
  provenance handling remain intact.
- Appended one mocked-HTTP regression to `apps/agent/tests/test_osm_failover.py`
  proving two failures followed by Asia success, with failed endpoint evidence
  retained and a source-backed row returned.

## Verification

- Focused OSM failover tests: `4 passed, 1 warning in 0.93s` (exit 0).
- Agent full suite: `383 passed, 1 warning in 45.17s` (exit 0).
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116
  total` (exit 0).
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.
- No web files changed in this slice, so web typecheck/build were not rerun.

## Real-source evidence and limits

- A bounded direct probe of
  `https://ovp.dresel.systems/api-as/interpreter` returned HTTP 200 JSON with
  ODbL attribution and Karachi-area data. The endpoint is listed in the current
  OSM public-instance table as free Asia coverage; production now uses it only
  in org-scoped failover.
- No paid provider, Gemini, database write, migration, seed, or key access was
  used.
