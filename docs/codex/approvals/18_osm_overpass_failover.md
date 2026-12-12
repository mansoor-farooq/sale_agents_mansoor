# 18 — Free OSM Overpass endpoint failover

**Status:** PENDING_REVIEW — implemented and verified on 2026-12-12;
continuous mode did not pause for external approval.

## What was done

- `docs/codex/TASK.md` adds Slice 7 with the exact bounded scope.
- `apps/agent/sources/layer_j_osm.py:16-20,127-191` keeps the primary
  `overpass-api.de` endpoint and adds the documented free
  `overpass.private.coffee` fallback. The same read-only query, User-Agent,
  per-host limiter, cache key, and ODbL provenance are preserved. Endpoint
  failures are appended to `_source_errors` and `_source_provenance`; the
  final failure still raises through the existing visible error path.
- `apps/agent/tests/test_osm_failover.py` adds offline regressions for
  primary-failure/fallback-success and all-endpoints-fail. Existing tests were
  not edited.

## Verification output

- Focused agent tests: `3 passed, 1 warning in 0.91s`; exit 0. The combined
  failover/provenance check also passed earlier with `15 passed`.
- Full agent suite: `361 passed, 1 warning in 44.94s`; exit 0. Warning is only
  pytest cache permission.
- Full API suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed,
  116 total`; exit 0.
- `git diff --check`: exit 0; existing LF/CRLF conversion warnings only.
- Day 7 benchmark rerun: `python -m bench.run_bench --variant day7` exited 0;
  seed rows `0`, gold rows `0`, paid-provider calls `0`, Gemini `0 / 0`, and
  release gate `UNVERIFIED`.

## Live follow-up

A bounded Karachi/FMCG probe attempted the primary and fallback public endpoints.
The process ended with a visible `JSONDecodeError` from a non-JSON public
response after the failover path; it did not return fabricated rows or silently
convert the failure to an empty success. The offline regressions remain the
authoritative deterministic proof of endpoint ordering and error visibility.

The endpoint choice follows the current OpenStreetMap public Overpass instance
list: <https://wiki.openstreetmap.org/wiki/Overpass_API>.

## Safety and limitations

No paid provider, Gemini, key, database, migration, seed, dependency, or
existing test body was touched. The fallback is still a public shared OSM
resource and can be overloaded; source errors remain visible rather than being
converted to fabricated or silent empty data. The live Wikidata probe produced
five candidates, while the live OSM probe previously timed out; a future live
probe is needed to measure whether the fallback improves Karachi yield.
