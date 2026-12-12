# Slice 60 — Owner-approved real free-only campaign run

Date: 2026-12-12 (Asia/Karachi)
Status: FAILED_ACCEPTANCE — bounded run completed, but the result is not a valid B2B FMCG cohort.

## Owner scope and safety

One campaign was created for the existing InfoTech organization and Ahmed SUPER_ADMIN:

- Campaign: `Owner-approved free-only Karachi FMCG — 2026-12-12`
- Campaign id: `c66c9dfa-9801-41ea-8406-a4e51b32e938`
- Config: Karachi, Pakistan, FMCG; `limit=10`, `maxCompanies=10`, OSM enabled,
  Wikidata enabled, `free_only=true`, `freeOnly=true`, `salesOnly=true`,
  `verifiedOnly=true`, `includeJobSignals=false`
- `FREE_ONLY_LOCKDOWN=True` was retained.
- No migration, seed, reset, deletion, credential change, or paid-provider call was made.
- User, Organization, SavedIcp, SourceConfig, and ServiceConfig rows were not modified.

The first same-campaign attempt failed at discovery because OSM Overpass endpoints
returned 502/invalid JSON/timeout responses and Wikidata returned no result for the
literal `FMCG` term. The same campaign was retried once with the already-approved
broad Wikidata discovery terms (`tea`, `spices`, `beverages`, `food`, `biscuits`,
`confectionery`, `consumer goods`, `FMCG`). No second campaign was created.

## DB result

Campaign status is `COMPLETED`, with a partial run summary:

```text
requested=10, discovered=10, researched=10, savedLeads=10,
qualified=0, failed=2, lead_status=NEEDS_REVIEW (10)
```

Protected-row/count checkpoint after the run:

```text
Organization=3  User=23  SavedIcp=0  SourceConfig=0  ServiceConfig=9
Campaign=1      Company=10 Lead=10  DecisionMaker=0 Evidence=10
```

All 10 saved companies came from `LAYER_J_OSM`; every row has an OSM node URL,
but `domain=null`, `website=null`, and no official-domain pass. The saved cohort was:

| Saved company | Finding |
|---|---|
| Bhashani Sweets | B2C sweets listing |
| Dhaka Sweets | B2C sweets listing |
| Famouse Sweets and Bakers | B2C sweets/bakery listing |
| Fresco Sweets | B2C sweets listing; one phone present |
| Indigo Textile | Wrong industry |
| Lavish Sweets & Bakers | B2C sweets/bakery listing |
| Madina Sweets | B2C sweets listing |
| Mansalwa Sweets & Bakers | B2C sweets/bakery listing |
| New Mamar Sweet | B2C sweets listing |
| Tauhfa e Shireen Mithai Shop | B2C sweets listing |

This fails the real-B2B/no-junk requirement. No cleanup was attempted.

## Resolver, contacts, and A5/A7

- Official-domain resolver: `10/10 UNKNOWN`, `approval_status=PENDING_REVIEW`,
  reason `no_source_provided_website_slug_guessing_prohibited`.
- Decision makers: `0` persisted. The pipeline reported 10 unnamed fallback routes,
  not source-backed named A5 decision makers.
- Evidence: `10` OSM directory-listing evidence rows, all `isVerified=false`.
- Company emails: none saved; company phones: `1` saved (`Fresco Sweets`).
- A7: `emails_checked=0`, `company_emails_checked=0`; no Free MX
  `LIKELY_VALID` result was produced.
- No source-backed contact or decision-maker acceptance was achieved.

## Provider ledger

The returned run ledger showed:

```text
osm:    capability=discovery, answered=1, failed=2, lastFailure=ERROR
gemini: capability=llm_generation, answered=0, failed=10,
        lastFailure=BLOCKED,
        lastFailureReason=final_validator_only_and_daily_cap_zero
paid providers: 0 outbound calls
Gemini:         0 outbound calls; 10 policy-block ledger events
```

The provider policy therefore remained fail-closed: paid providers were not called,
Gemini was not called, and keys were untouched. The two OSM errors are retained as
run evidence.

## UI verification

`http://localhost:3000` was reachable, but the computer-use check opened
`/login?next=%2Fdashboard`. No authenticated browser session was available. I did
not guess a password, reset a user, or create an account, so the campaign rows could
not be visibly opened in the UI during this run. The UI verification is therefore
BLOCKED by authentication, independently of the DB evidence above.

## Pipeline finding and disposition

The OSM discovery filters currently admit `craft`/bakery/confectionery and retail
shop listings, and those candidates can fill the bounded limit before Wikidata
companies are considered. The sales-only flag did not prevent the B2C listings or
the unrelated textile row. Official-domain resolution correctly refused to guess
domains, leaving all rows in review.

Disposition: preserve the single run as evidence; do not delete or mutate its rows.
The acceptance gate remains failed. A future repair must add a strict B2B FMCG
quality gate and source-priority/limit handling, then obtain owner approval before
any rerun or cleanup. This record contains no fabricated company, domain, contact,
or decision-maker facts.

## Authenticated API recheck

After the owner supplied credentials, the existing `SUPER_ADMIN` session was used
for read-only verification. The API returned the same campaign id and status:

```text
campaign status=COMPLETED
totalDiscovered=10  totalResearched=10  totalQualified=0
totalFailed=2      savedLeads=10
sourcesUsed=LAYER_J_OSM:10
runSummary.outcome=PARTIAL
runSummary.providerProblems={ osm: ERROR, gemini: BLOCKED }
```

Current organization-scoped read-only API snapshot:

```text
ServiceConfig=9  SourceConfig=0  SavedIcp=1
Company=10       Lead=10        DecisionMaker=0
```

The lead and company endpoints independently returned `10/10` records with all
lead statuses `NEEDS_REVIEW`; the review queue returned `10/10` domain records as
`UNKNOWN` with `PENDING_REVIEW`. Company records contained `0` websites/domains,
`0` emails, `1` OSM phone, and `0` decision makers. No write endpoint was called
during this recheck. The UI remains unverified because browser automation cannot
initialize in this environment, although the login endpoint itself is reachable.
