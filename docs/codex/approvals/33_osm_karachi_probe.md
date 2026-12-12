# 33 — Karachi OSM free-source connectivity probe

**Status:** PENDING_REVIEW — operational evidence only; no production code was
changed.

## Probe

- Source: existing `LAYER_J_OSM` implementation.
- Query: Pakistan, Karachi, industry `food`, limit `50`, sales-only mode.
- Endpoints attempted in the existing bounded failover order:
  `https://overpass-api.de/api/interpreter`, then
  `https://overpass.private.coffee/api/interpreter`.
- No paid provider, Gemini, database write, migration, or seed was used.

## Exact result

The source raised a visible `JSONDecodeError` after both endpoints failed. The
run evidence retained all failures:

1. `overpass-api.de`: `ReadTimeout`, status `0`.
2. `overpass.private.coffee`: `JSONDecodeError: Expecting value`, status `0`.

The source provenance ledger contained `ERROR` records for both endpoints with
retrieval timestamps, parser version `osm-overpass-v2`, and ODbL attribution.
No empty success or fabricated company rows were returned.

An additional free endpoint health probe against
`https://overpass.kumi.systems/api/interpreter` returned HTTP `200` but an HTML
OSM3S runtime error (`open64 ... /osm3s_osm_base`), not JSON. It was therefore
not added to production failover based on this evidence.

For evidence collection only (without changing production endpoint order), the
OSM Wiki-listed Asia endpoint `https://ovp.dresel.systems/api-as/interpreter`
was used in a bounded Karachi-food probe. It returned 50 source rows and the
review exporter wrote 50 `PENDING_HUMAN_REVIEW` rows to
`apps/agent/bench/review/2026-12-12_osm_karachi_food_candidates.json`.
Exactly one row carried an explicit website; the remaining website fields stay
empty. All rows retained Karachi only when OSM supplied it, with no inferred
city/domain values.

## Next

OSM coverage remains unavailable for this probe until a public endpoint responds
or a future bounded failover slice is approved. The Wikidata review cohort is
still usable and source-backed; its rows remain pending human review.
