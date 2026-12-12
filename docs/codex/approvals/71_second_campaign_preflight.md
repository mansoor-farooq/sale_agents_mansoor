# Slice 71 — Owner-approved bounded free-only Karachi FMCG campaign

Status: `PENDING_REVIEW`

## Purpose

This packet records the one owner-approved bounded campaign run. The normal
campaign API path was used after the owner explicitly allowed its standard
`SourceConfig.upsert` for `LAYER_J_OSM` and `LAYER_L_WIKIDATA` only.

## Proposed single-run configuration

```json
{
  "country": "Pakistan",
  "city": "Karachi",
  "industry": "FMCG",
  "limit": 10,
  "enableOsm": true,
  "enableWikidata": true,
  "verifiedOnly": true,
  "salesOnly": true,
  "includeJobSignals": false,
  "target_services": ["FBR_INVOICING", "WMS", "ORDER_BOOKING"]
}
```

`FMCG` is now expanded only into the owner-confirmed Wikidata vocabulary. OSM
remains a free source with visible endpoint failures; Wikidata candidates still
require resolver, first-party crawl, and Review Queue approval.

## Protected invariants before and after approval

- Never delete or modify `User`, `Organization`, `SavedIcp`, `SourceConfig`, or
  `ServiceConfig` rows.
- Do not run migrations, seeds, cleanup, or campaign deletion.
- Keep `FREE_ONLY_LOCKDOWN=true`; paid-provider calls and Gemini calls must be
  exactly zero.
- Existing campaign/company/lead rows must be counted before and after; any
  unexpected change pauses the run.

Current read-only baseline from the authenticated API recheck (no write
endpoint used): `Organization=3`, `User=23`, `SavedIcp=1`, `SourceConfig=0`,
`ServiceConfig=9`, `Campaign=1`, `Company=10`, `Lead=10`,
`DecisionMaker=0`. The existing campaign remains `COMPLETED` with 10
`NEEDS_REVIEW` leads and 10 `UNKNOWN` domains.

## Read-only acceptance checks after explicit approval

1. Campaign status and exact config are read back from the API/DB.
2. Company rows are checked for source URL, source provenance, and junk-domain
   rejection; no search filter is accepted as a company fact.
3. Domain resolver status is separated into `PASS` and `UNKNOWN/Review Queue`.
4. Only resolver/company-fit `PASS` rows may proceed to first-party contacts,
   A5 decision makers, and A7 syntax+MX `LIKELY_VALID` checks.
5. Provider ledger is checked for paid=0 and Gemini=0, with blocked/error states
   visible rather than converted to empty results.
6. Protected-row counts are compared with the preflight snapshot.

## Execution result (2026-12-12)

- Campaign id: `43041c09-8f09-4efc-aa15-ea7611c28d96`.
- The single bounded request used `limit=10`, Karachi/Pakistan, industry
  `FMCG`, `enableOsm=true`, `enableWikidata=true`, and target services
  `FBR_INVOICING`, `WMS`, `ORDER_BOOKING`. No second campaign was run.
- API status: `COMPLETED`; outcome: `PARTIAL`; requested `10`, discovered `5`,
  researched `5`, saved leads `5`, qualified `0`, failed `2`, save failures `0`.
- `sourcesUsed`: `LAYER_L_WIKIDATA=5`. OSM returned a visible `ERROR`; no OSM
  company row was silently substituted.

### Saved companies and domains

| Company | Domain / website | Source | Domain resolver | Review reason |
|---|---|---|---|---|
| Millac Foods | `millacfoods.com` / `https://millacfoods.com/` | Wikidata | `PASS`, approval `PENDING_REVIEW` | missing OG/JSON-LD/address/phone matches |
| Eatara | `eatara.pk` / `https://www.eatara.pk` | Wikidata | `PASS`, approval `PENDING_REVIEW` | address/phone match missing |
| SadaPure | `sadapure.com` / `https://sadapure.com` | Wikidata | `PASS`, approval `PENDING_REVIEW` | address/phone match missing |
| Cherish Foods | `cherishfoods.pk` / `https://www.cherishfoods.pk` | Wikidata | `PASS`, approval `PENDING_REVIEW` | address/phone match missing |
| Unilever Pakistan | no saved domain; source P856 was `http://www.unilever.pk/` | Wikidata | `UNKNOWN`, approval `PENDING_REVIEW` | `ROBOTS_DISALLOWED` |

The four resolver `PASS` values are candidate passes only; none is an
approved official domain because all four remain in the Review Queue.

### Leads, contacts, and decision makers

- Exactly `5` campaign leads were saved, all `NEEDS_REVIEW`; `0` were
  qualified/sales-ready.
- Company emails: `0`; company phones: `0`; free MX `LIKELY_VALID`: `0`.
- Persisted A5 decision makers: `0`.
- No post-gate contact crawl ran because no candidate had reviewer-approved
  official-domain evidence and the campaign had no confirmed `icp_policy`.
- Gemini shadow metadata was visible as `BLOCKED` with
  `no_claims_passed_deterministic_checks`; legacy score/status stayed unchanged.

### Provider and protected-row evidence

- Paid-provider outbound calls: `0` (FREE_ONLY_LOCKDOWN remained active).
- Gemini outbound calls: `0`; Gemini validator events were policy-blocked and
  visible in lead evidence shadow.
- Run summary provider problems: `osm=ERROR`, `gemini=BLOCKED`.
- The normal API path created exactly the two owner-approved source rows:
  `LAYER_J_OSM` and `LAYER_L_WIKIDATA`. No other provider was enabled.
- Read-only post-run counts: `SourceConfig=2` (the approved 0→2 exception),
  `ServiceConfig=9`, `SavedIcp=1`, `Campaign=2`, `Company=15`, `Lead=15`, and
  current-organization users `14`. The preflight global protected baseline was
  `Organization=3`, `User=23`, `SavedIcp=1`, `ServiceConfig=9`; no write endpoint
  targeted User, Organization, SavedIcp, or ServiceConfig.
- `git diff --check`: exit code `0` (only existing LF/CRLF warnings).

## Post-run verification

- Agent: `.venv\Scripts\python.exe -m pytest -q` → `429 passed, 1 warning in
  50.29s` (exit code `0`).
- API: `npx jest --runInBand` → `Test Suites: 19 passed, 19 total`; `Tests:
  116 passed, 116 total` (exit code `0`).
- Web was not changed in this run, so web typecheck/build were not rerun here;
  the prior release gate remains the last web verification.
- Runtime health after verification: Web `http://localhost:3000/` → `200`, API
  `http://localhost:3001/api/health` → `200`, Agent
  `http://localhost:8001/health` → `200`.

## Offline benchmark recheck

The frozen real-probe benchmark was rerun without a campaign:
`python -m bench.run_bench --variant frozen_real_probe --results
bench/review/2026-12-12_frozen_real_probe_cohort.json --baseline
bench/runs/2026-12-11_day1.json`. It reports `Release gate: UNVERIFIED`,
official-domain abstention `100.0%`, source-backed contact yield `80.0%`,
unsourced-contact rate `0.0%`, paid-provider calls `0`, Gemini calls `0`, source
errors `4`, and robots denied `1`. Recall/precision/freshness/latency remain
honestly `UNVERIFIED` because no human gold rows exist.
- Owner approval for the two free `SourceConfig` upserts was received before
  execution; no further campaign run is authorized by this log.

## Execution safety decision

The owner explicitly allowed the normal `POST /api/campaigns` path to upsert
only `LAYER_J_OSM` and `LAYER_L_WIKIDATA`. The resulting `SourceConfig=2`
matches that exact exception. No other protected row type was targeted, and no
second campaign or cleanup action was run.
