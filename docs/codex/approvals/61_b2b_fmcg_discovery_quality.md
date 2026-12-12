# Slice 61 — Offline B2B FMCG discovery-quality repair

Date: 2026-12-12 (Asia/Karachi)
Status: PENDING_REVIEW — implemented and offline-verified; no live rerun performed.

## Root cause from the bounded campaign

The real campaign saved ten OSM rows, but the verified-only path treated each
OpenStreetMap node URL as a canonical domain candidate. FMCG OSM filters also
included generic craft/bakery/confectionery records, so B2C sweets listings
filled the global limit before Wikidata could contribute. Wikidata candidates
with explicit `P856` websites were additionally vulnerable to the generic
reliability/domain gate.

## Changes

- `apps/agent/tools/lead_quality.py`
  - Added an exact observed-tag FMCG B2B gate for OSM (`industrial`, wholesale/
    distributor office, `shop=wholesale`, or `man_made=works`). Craft, retail,
    restaurant, and unrelated tags are rejected in verified FMCG discovery.
  - OSM provenance URLs are no longer treated as official company domains;
    source-backed domainless OSM B2B rows remain reviewable.
  - Wikidata is eligible only with a valid explicit website and visible source
    reliability; the Wikidata entity URL is never promoted to the company domain.
- `apps/agent/sources/layer_j_osm.py`
  - Applies the verified-only FMCG tag gate before the source contributes to the
    global limit, allowing later free sources to run when OSM rows are rejected.
- `apps/agent/agents/a1_discovery.py`
  - Passes the verified-only context into source discovery.
- `apps/agent/tests/test_b2b_fmcg_discovery_quality.py`
  - Added four offline regressions for B2C rejection, B2B OSM acceptance,
    provenance/domain separation, Wikidata website eligibility, and zero paid/
    Gemini ledger entries.
- `docs/codex/TASK.md` and this approval register were updated.

No live campaign was rerun, and Slice 60 database rows were not mutated.

## Verification

Focused new tests:

```text
4 passed, 1 warning in 2.14s
```

Full agent suite:

```text
422 passed, 1 warning in 62.62s (0:01:02)
```

API suite:

```text
Test Suites: 19 passed, 19 total
Tests:       116 passed, 116 total
Snapshots:   0 total
Ran all test suites.
```

`git diff --check`: exit code 0. Existing LF/CRLF conversion warnings only.
No web files changed, so web typecheck/build were not rerun for this agent-only
slice.

## Remaining owner input

The real acceptance gate is still failed until a later owner-approved single
rerun confirms that B2C OSM rows no longer consume the limit and that Wikidata
or another free source supplies source-backed B2B FMCG candidates. The existing
Slice 60 campaign must remain preserved as evidence; no cleanup or second live
run was performed here.
