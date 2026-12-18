# Plan: campaign lead comes with company contacts

Written 2026-12-16 from the owner's requirement and a code read (no tests or app run).
Rules: `AGENTS.md`. Replaces `TASK-contact-extractor.md` as the current plan.

## Requirement

- A campaign lead arrives with its company website researched and public contacts attached, automatically.
- Decision-maker name, role, public email, phone, and a source for every fact, linked to the company.
- Earlier contacts are kept and deduplicated; new evidence updates the record.
- Sales user reads lead, company and contacts, does outreach in their own channel, logs the follow-up.
  The app sends no email.
- Pasting a website by hand is a separate, optional workflow. Extra verification or charges are a later,
  explicit feature.
- UI redesign later. Purchase intelligence is out of scope (needs dated purchasing evidence).

## What the code already does

- The campaign does research websites: `LAYER_G_WEBSITE` uses the same `crawl_site` and
  `extract_contact_evidence` as the manual preview. The preview endpoint does not need to be wired in.
- `a5_dm_finder.py` turns website `person` records into decision-makers; `persist_lead_bundle` saves them.
- Company email and phone are saved as `Claim` rows with excerpt and URL.
- Lead status and notes can be logged from the web app. No email sending found in `apps/api`.

## Gaps, in build order

### 1. Saved records update and deduplicate (`apps/agent/tools/db.py`, `persist_lead_bundle`)

- A matched decision-maker is only linked (`continue`); new title, email or phone is dropped.
- Match needs the same email, or same name **and same source URL**, so one person seen on `/team`
  and `/about` can be saved twice. Match on normalized name within the company instead.
- Merge rule (proposed): fill empty fields; replace a filled field only with evidence observed later;
  never replace a value with empty.

Done: rerun adds no duplicate, a new phone appears, a blocked crawl erases nothing.

### 2. Every person fact has a source

- `build_page_evidence` (`tools/claims.py`) makes company claims only. A decision-maker has one
  `sourceUrl`, so name, role, email and phone have no excerpt of their own.
- Save `person.role`, `person.email`, `person.phone` claims (field names already exist in `claims.py`).

Done: each shown person value has a URL and excerpt.

### 3. Which leads get researched

- Contact research runs only for companies in `contact_eligible_company_keys` (`a3_research.py`,
  contact pass), and needs a website. Confirm how that set is built.
- The campaign stage counts failed crawls, but the reason does not reach the lead. Save a per-company
  result and show it on the lead: no website, crawl blocked, not eligible, or nothing public found.

Done: no lead is silently without contacts.

### 4. Lead shows contacts and follow-up

- Lead page shows people and company contacts with source links.
- The web app sends only the status; the API also accepts `nextFollowUpAt`. Add that input.

## Not checked

- `persist_lead_enrichment` (single-lead re-enrich) may have the same merge gap.
- Whether the manual preview's save (`companies.service.ts`) matches the same people as the campaign save.
- Slice A/B of the old plan look present in code; tests not run.
