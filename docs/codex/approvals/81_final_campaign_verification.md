# Slice 81 — Final bounded campaign and persistence evidence

Status: `PENDING_REVIEW`

## Run boundary

- Reused the owner-approved campaign
  `8dc6ff49-a537-40a8-85bc-2f2b09ba3b1e`; no new campaign row was created.
- Config remained bounded: Pakistan/Karachi, FMCG, limit `10`, OSM + Wikidata,
  confirmed `karachi-fmcg-v3` ICP, `freeOnly=true`, `salesOnly=true`, and
  `verifiedOnly=true`.
- No user, organization, SavedIcp, ServiceConfig, migration, seed, cleanup,
  or key change was performed.

## DB result after final rerun

Read-only queries returned:

```text
Campaign: COMPLETED
totalDiscovered=5  totalResearched=5  totalQualified=2  totalFailed=4
Lead rows=6 (historical same-campaign rows), distinct companies=6
QUALIFIED=2  NEEDS_REVIEW=4
DecisionMaker rows linked to campaign=1
```

Current source-backed named result:

```text
Company: Shan Food Industries
Domain: shanfoods.com
Lead: QUALIFIED
Phone: +922135053076 (official website evidence)
DecisionMaker: Sikander Sultan — Chairman
Source URL: https://www.shanfoods.com/about/
Source type: LAYER_G_WEBSITE
```

Other discovered candidates remained review/rejected according to observed
city/domain evidence; no name, domain, email, or phone was filled by guesswork.
No public email was observed for this run, so email remains empty.

## Domain/review and provider evidence

- Official-domain review queue retained `PASS`/review metadata for source-
  provided candidates and `UNKNOWN` for the robots-disallowed Unilever host.
- Company-fit gate: `1` company PASS, `2` rejected, `2` needs evidence; only
  the PASS company entered post-gate contact research.
- Contact research: `contacts_researched=1`, `companies_with_contacts=1`,
  `paid_contact_providers=0`.
- A5: `decision_makers_found=1`, `named_decision_makers_found=1`,
  `fallback_routes_found=0`.
- Verification: `emails_checked=0`, `company_emails_checked=0`.
- Run summary visibly recorded OSM `ERROR` and Gemini `BLOCKED`; FREE_ONLY policy
  kept paid provider calls at `0` and Gemini outbound calls at `0`.

## Protected-row checkpoint

```text
After final rerun: User=23  Organization=3  SavedIcp=0
SourceConfig=2  ServiceConfig=9
```

The two SourceConfig rows are the previously owner-approved OSM/Wikidata free
source rows; no additional paid source row was provisioned.

## Health/UI checks and limitations

- API health `http://127.0.0.1:3001/api/health`: `200`.
- Agent health `http://127.0.0.1:8001/health`: `200`.
- Web login route `http://127.0.0.1:3000/login`: `200`.
- Internal browser/CUA could not initialize because its kernel asset path was
  unavailable in this environment, so authenticated visual UI proof is not
  claimed. DB persistence is directly verified; the UI still needs a browser
  session for screenshot-level confirmation.
- Human-labelled 150-company Karachi FMCG gold data is still required before
  benchmark precision/recall and the 2pp release gate can be marked measured.
