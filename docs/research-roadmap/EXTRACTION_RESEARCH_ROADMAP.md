# Extraction and Research Roadmap

**Date:** 2026-12-07
**Checkout inspected:** `main` at `d7173ed` plus the uncommitted working-tree changes present on this date.
**Method:** static reading of code, schema, seed, docs and a few public provider pages. No tests, services, database queries, campaigns or provider calls were run. `.env` was not read.
**Goal being planned for:** InfoTech Solutions sells software, integrations and IT services. The application must find **buyers** (operating businesses), not vendors, consultants, directories or articles.

Words used below:

- **Confirmed (static):** the code does this. It does not prove that a particular campaign failed this way.
- **Hypothesis:** the code makes it likely; one runtime check settles it.
- **Unverified:** not established.

Seven facts are kept separate everywhere: what we sell, what the target does, what software the target uses, evidenced operational need, expressed purchase intent, identified decision-maker, verified contact channel.

---

## 1. Executive diagnosis

The pipeline shape (A1 to A9, tenant services, source registry, evidence table, review queue) is sound and worth keeping. **No rewrite is needed.** The problems are in what each stage is allowed to claim, and in wiring between the API's source registry and the agent.

The most serious findings, in order:

| # | Finding | Status |
| --- | --- | --- |
| 1 | **Source codes do not match.** The seed registers `LAYER_E_WEBSITE`, `LAYER_D_SEARCH`, `LAYER_G_JOBS`; the agent looks for `LAYER_G_WEBSITE`, `LAYER_E_SEARCH`, `LAYER_D_SECP`, `LAYER_H_JOBS`. For a tenant with these rows, website research and SECP are **skipped** during enrichment, so website emails, team pages and website-based decision-makers never appear. | Confirmed (static); check the live `SourceConfig` rows |
| 2 | **FBR lookup can invent registration.** Any HTTP 200 page containing the word "active" marks the company ATL-active and sales-tax registered, then emits an FBR invoicing signal at 0.92 reliability. SECP has a similar weakness. | Confirmed (static); page response unverified |
| 3 | **Tenant kill switch does not stop discovery.** Disabled sources are filtered out of the list, and a missing config is treated as runnable. | Confirmed (static) |
| 4 | **Discovery searches for what we sell.** With the form defaults (all services selected), about 9 of the 10 executed queries quote one of our own service names, which tends to surface vendors and articles. | Confirmed (static); result mix unverified |
| 5 | **Requested filters are saved as observed facts.** Industry, city and area from the form are written onto every search hit. | Confirmed (static) |
| 6 | **A lead can become `QUALIFIED` with no named decision-maker, no contact and no website fetch.** | Confirmed (static) |
| 7 | **There is no active decision-maker search.** `dm_search_queries()` has no caller. | Confirmed (static) |
| 8 | **Resume does not resume, and results are saved only at the very end.** | Confirmed (static) |
| 9 | **The "waterfall" run screen simulates hits** from source reliability and charges credits. | Confirmed (static) |
| 10 | **Two paid adapters no longer fit current provider APIs** (Apollo search returns no email; Prospeo domain-search is no longer documented), and the configured Anthropic model is retired. | Docs checked 2026-12-07; live behavior unverified |

**Smallest first milestone (details in section 7):** stop the pipeline from manufacturing facts and make source outcomes honest, **then** align the source codes. The order matters: aligning codes first would switch on a website crawler that currently turns blocked pages and missing cart buttons into sales claims.

---

## 2. Current application map

```mermaid
flowchart TD
  UI[Campaign form<br/>web campaigns/page.tsx] --> API[POST campaigns<br/>campaigns.service.ts create]
  API -->|no auth header, 3s timeout| DISP[agent /internal/campaigns/dispatch<br/>main.py]
  DISP --> A1[A1 discovery<br/>waterfall C,B,E,A]
  A1 --> A2[A2 identity]
  A2 --> A3[A3 research<br/>G,B,D,F,I filtered by SourceConfig codes]
  A3 --> A4[A4 opportunity<br/>tags + keywords]
  A4 --> A5[A5 decision-makers<br/>reads collected data only]
  A5 --> A6[A6 contact attach]
  A6 --> A7[A7 email check]
  A7 --> A8[A8 score]
  A8 --> A9[A9 sales text]
  A9 --> SAVE[(save_result<br/>tools/db.py)]
  SAVE --> READ[API companies / leads / evidence]
  READ --> WEB[Lead list, drawer, DM card, review queue]
```

| Stage | Files | What it really does |
| --- | --- | --- |
| Form | `apps/web/app/(dashboard)/campaigns/page.tsx:420-459` | Sends comma-joined industry/city/area, all selected services, service signals and descriptions as keywords. |
| API | `apps/api/src/campaigns/campaigns.service.ts:78-229` | Forces `salesOnly`, `verifiedOnly`, no job signals; passes other config keys through; dispatches. |
| Discovery | `agents/a1_discovery.py`, `sources/waterfall.py:57-147` | Chambers and FBR return rows only from imported data; search does the real work; internal DB last. |
| Identity | `agents/a2_identity.py`, `tools/identity_matcher.py` | Domain, NTN, SECP, phone, social, fuzzy name. |
| Research | `agents/a3_research.py`, `sources/layer_*.py` | Skips companies researched in the last 30 days. |
| Opportunity | `agents/a4_opportunity.py` | Rule matching. The LLM client is created but not used. |
| Decision-makers | `agents/a5_dm_finder.py` | Regex on website snippets, chamber representative, B2B contacts. |
| Contact / verify | `agents/a6_enrichment.py`, `a7_verification.py`, `tools/email_verify.py` | Name-fragment email match; ZeroBounce or MX. |
| Score / intel | `agents/a8_scorer.py`, `a9_sales_intel.py` | 8-dimension score; only A9 calls an LLM. |
| Persistence | `tools/db.py:276-647` | One write at the end of the run. |

`AGENTS.md` does not exist in this checkout. `packages/shared-types` holds only a few enums and summaries; the real UI contract is `apps/web/lib/types.ts`.

---

## 3. Capability and gap matrix

### 3.1 Verification of observations A to P

Paths are under `apps/agent/` unless stated.

| ID | Observation | Observed behavior (file:line) | Business impact | Confidence / limits | Planned action | Runtime check? |
| --- | --- | --- | --- | --- | --- | --- |
| A | Sold service added to discovery | **Confirmed.** `tools/query_builder.py:100-104` adds `"<service name>"` queries; `sources/layer_e_search.py:181,195` runs the first 10 at most. Form selects all services by default (`campaigns/page.tsx:294-299`). `-jobs -list -directory` suffixes at `query_builder.py:116-119`. | Likely to surface competitors, consultants and tutorials. | High for query text; result mix unmeasured. | Discovery queries describe the **buyer** (business type + place). Service names move to a later research step. | Yes: label results of old vs new queries. |
| B | Requested industry/city/area stored as fact | **Confirmed.** `layer_e_search.py:221-224` copies request values (possibly `"SITE, Korangi"`) onto each hit; country defaults to Pakistan. They add 30 business-fit points (`a8_scorer.py:86-90`). | Wrong location and industry look verified; filters and scores lie. | High. | Store as `searched_for`, set observed fields only from a page passage. | No |
| C | Exclusions remove discovery evidence | **Confirmed.** Hits are dropped at `layer_e_search.py:207-213` (silently) and `tools/lead_quality.py:93-100`. Directory pages are never read for the businesses they list. Title marker `"companies in "` also matches the query's own wording. Two separate domain lists. | Real buyers listed only in directories are lost. | High. | Classify the page: save no directory page **as** a company, but allow permitted sources to yield companies **from** it. | Measure rejected-but-useful rate. |
| D | Verified gate uses provider reliability | **Confirmed.** `lead_quality.py:119-125` requires >= 0.80; search is a constant 0.80 (`layer_e_search.py:27,241`), so every search hit with a domain passes. | "Verified only" verifies nothing about the company. | High. | Gate on entity evidence: name + address or phone seen on the company's own page or a registry row. | No |
| E | Evidence verified from source reliability | **Confirmed.** `a3_research.py:92` `is_verified = reliability >= 0.85`. UI shows "Verified" (`apps/web/components/leads/LeadEvidenceDrawer.tsx:107-108`). | "No cart found" and FBR guesses display as verified. | High. | Separate source quality, entity attribution and claim verification. | No |
| F | Keywords and signal types promote to CONFIRMED | **Partly confirmed.** `a4_opportunity.py:11-19,147-157` lets any matched evidence of type `DIRECT_STATEMENT`/`NEWS_ANNOUNCEMENT`/etc. force CONFIRMED, with substring matching (`:123-125`). **No current source emits those types** (only disabled job signals emit `JOB_POSTING_SPECIFIC`), so it is latent in customer campaigns. Today's risk is substring and tag matches producing PROBABLE. Custom tenant services get codes no source tags. | A future news adapter would confirm needs from unrelated facts. Custom services get no opportunities. | High. | CONFIRMED only for a quoted requirement from this entity about this service. Replace substring rules with per-service evidence rules. | No |
| G | Tech markers become `existing_erp` | **Confirmed.** `tools/scraper.py:34-37` matches `sap.com`, `odoo`, `/web/login`, etc. anywhere in raw HTML; `sources/layer_g_website.py:122-124` assigns `existing_erp`. Also `"mage/"` (`scraper.py:32`) matches any `image/` path as Magento. Saved with `COALESCE`, so a wrong value persists. | A SAP reseller or a page linking to SAP is recorded as a SAP user. | High. | Mentions, sells, links and uses become different claim types. | No |
| H | Absence becomes a gap | **Confirmed.** No website field gives `WEBSITE_GAP` (`layer_g_website.py:31-44`). No cart markers gives an e-commerce gap (`:154-165`). A 401/403/429 or robots-blocked home page is still "analyzed", because only status 0 returns early (`:70-72`, `scraper.py:281-290,312-324`). | Blocked or unread sites generate sales pitches. | High. | Four states: not discovered, not accessible, not observed, confirmed absent. | No |
| I | `dm_search_queries()` has no caller | **Confirmed.** Only the definition at `query_builder.py:158-171`. | No search for people at all. | High. | Connect it inside a bounded DM research step. | No |
| J | A5 relies on collected data | **Confirmed.** `a5_dm_finder.py:91-138`. It cannot search, and nothing checks current employment. `observed_dms` and `chamber_representative` have no live producer (only imported rows could carry them). With tenant roles, the name pattern is compiled `IGNORECASE` (`:36-42`), so ordinary word pairs can become names. | Few or false people; stale roles. | High. | Section 5.8. | Yes: precision on fixtures. |
| K | Email by name fragment; company phone on person | **Confirmed.** `a6_enrichment.py:38-45` matches any 3+ letter fragment as substring; `:50-56` copies company phone and WhatsApp to each person; `a7_verification.py:47-53` may then label that phone `B2B_PROVIDER`. | Wrong person gets another person's email or the reception number. | High. | Channel belongs to the company unless a source ties it to the person. | No |
| L | Homepage as source for provider contacts | **Confirmed.** `sources/layer_i_b2b.py:70,117,154,211`; cache rewrite `:170-178`. | UI "Source" link does not show the person. | High. | Store provider reference + response date; keep provider-supplied source URLs (Hunter returns them). | No |
| M | Cache omits fields | **Confirmed.** Cached branch `layer_g_website.py:50-67` restores no team snippets, emails, addresses or social links. Also, a company researched under 30 days ago gets no enrichment (`a3_research.py:60-71`) but is written back with false/empty values and `lastResearchedAt = NOW()` (`tools/db.py:335-372`), so it can stay stale forever. | Second run loses decision-makers and overwrites facts. | High. | Cache the extraction result whole and versioned; never overwrite with "not collected". | Yes: run twice on fixtures. |
| N | `FieldWaterfallExecutor` only in tests | **Confirmed.** `sources/waterfall.py:220-324`, used only by `tests/test_waterfall_engine.py`. The API screen has its own simulator: `apps/api/src/waterfalls/waterfalls.service.ts:419-426` returns HIT/VERIFIED when reliability >= 0.8 and charges credits (`:470-475`). Campaigns never read `ProviderBudget`. | Users see enrichment and spend that never happened; no budget protects real calls. | High. | Label the screen "simulation" or disable it; connect one executor to real adapters. | No |
| O | Gate does not need a named DM | **Confirmed.** `a8_scorer.py:114,185-189`: an unnamed fallback route scores 50. Dashboard "sales-ready" is status only (`analytics.service.ts`), approval has no DM check (`leads.service.ts:412-431`). | "Sales-ready" leads with nobody to approach. | High. | Hard gate separate from score. | No |
| P | `salesOnly`/`verifiedOnly`, no job signals | **Confirmed and should be preserved.** `campaigns.service.ts:86-99`, `lead_quality.py:59-64`, `a3_research.py:77-81`. Gap: other keys pass through (`skip_db_persist`, `seed_companies`, `queries`, `import_rows`). | A crafted request can alter gates within its own tenant. | High. | Allow-list campaign config. Policy for hiring history in 5.10. | No |

**Synthetic score example for O** (not a real company; seed 4-bucket weights): website crawl skipped, FBR check returns the false positive, no email, no phone, no named person. Dimensions: relevance 66, need 55, fit 85, potential 45, DM 50, contact 20, confidence 92, freshness 95. Total is about **63.9: STRONG, no review reasons, `QUALIFIED`**.

### 3.2 Additional findings

| # | Finding (file:line) | Impact | Action |
| --- | --- | --- | --- |
| X1 | Source code mismatch: `apps/api/prisma/seed.ts:260-299` vs agent `code` values; `a3_research.py:42` filters enrichment by seeded codes. `organizations.service.ts:169` uses a third spelling (`LAYER_B_FBR`). New tenants clone the template rows. | Website and SECP research skipped; health events for search return `source_not_found`. | One shared code list plus a data fix and a contract test. |
| X2 | `tools/db.py:102-122` returns only enabled rows; `source_guard.py:32-33` treats missing as runnable; discovery uses that (`waterfall.py:111`). Zero rows also means all enrichment layers run. | Kill switch and permission status ignored. | Load all rows; unknown or missing means **do not run**. |
| X3 | `layer_b_fbr.py:104-115`; `layer_d_secp.py:33-40` (an echoed search term would match). | Invented registry facts. | Disable both live lookups; keep official-list import. |
| X4 | Search errors are caught and become `[]` (`layer_e_search.py:74-75,106-107,130-131`), then `SYNC_SUCCESS`. | Contradicts `SALES_ONLY_LEAD_FLOW.md` item 7: auth or quota failure looks like zero results. | Typed outcome: ok, empty, auth, quota, timeout, error. |
| X5 | `tools/db.py:57-84` swallows query errors; `save_result` still marks `COMPLETED` (`nodes.py:233-282`). | Silent data loss. | Raise; count persisted vs expected. |
| X6 | `resume()` only sets `RUNNING` (`campaigns.service.ts:445-454`); nothing re-dispatches. Persistence only in `save_result`. | Pause, crash or restart loses all research and spend. | Per-company checkpoints; real resume. |
| X7 | `campaign_halted` is returned (`nodes.py:102-107`) but not declared in `orchestrator/state.py:4-50`. LangGraph would drop it, so pause/cancel may end as `FAILED`. | Wrong status. | **Hypothesis**: confirm with one offline graph test. |
| X8 | Re-runs insert new `DecisionMaker`, `Evidence`, `CompanySignal` rows each time (`db.py:499-592`). | Duplicates. | Stable keys and upsert. |
| X9 | Agent writes no `lastVerifiedAt`, and drops `email_verified_at`. `company-quality.ts:41-48,105-107` then treats every agent record as stale; contacts show "Unverified"; `LIKELY` companies still count as sales-ready (`:86`). | Labels do not reflect the research. | Persist verification dates per claim. |
| X10 | `normalize_name` strips "industries", "traders", "enterprises", "services", "pakistan" (`identity_matcher.py:8-26`) and all non-Latin text. A2 merges on shared phone, or 0.85 similarity when either city is blank (`a2_identity.py:72-92`). | "X Traders" and "X Industries" merge; Urdu names become empty. | Section 5.6. |
| X11 | Single-company refresh: seed lacks `primary_source`/reliability (`main.py:215-229`), so defaults 0.7 fail the verified gate; `CROSS_SELL` also pulls up to 20 internal companies. | Refresh likely researches the wrong set. | **High-confidence hypothesis**; add an offline test, then give refresh its own path. |
| X12 | Agent dispatch and research endpoints have no secret check (`main.py:146,195`); compose publishes port 8001. Fetcher follows any candidate URL. ZeroBounce and Hunter keys sit in query strings and exception text is logged (`email_verify.py:74,102-106`, `layer_i_b2b.py:197,218`). | Anyone who reaches the agent can start spend for any org; possible key leakage and internal-address fetches. | Require the internal secret; block private addresses; redact logs. Treat as urgent if the agent is reachable beyond localhost. |
| X13 | Cache keys have no org (`layer_e:40`, `layer_g:48`, `layer_f:63`, `layer_i:168`, `layer_b:94`); social cache can key on bare name. | Cross-tenant reuse of paid results; same-name collisions. | Tenant-scoped keys (section 5.9). |
| X14 | The agent never reads `SuppressionEntry`, existing customers or competitor lists; it also ignores `sourceLayers`. | Opted-out or existing accounts can resurface. | Exclusion check before research. |

### 3.3 Requirement matrix

| Requirement | Existing implementation | Evidence | Gap | Impact | Proposed action | Runtime uncertainty |
| --- | --- | --- | --- | --- | --- | --- |
| Find buyers, not vendors | Domain/title block lists | `lead_quality.py` | No provider-vs-operator classification | Vendors become leads | Page and entity classifier with review state | Current vendor rate |
| Know what the target does | Copied from request | B | No observed industry | Wrong targeting | Evidence-backed business activity | None |
| Geography | Free text, two hub lists | `query_builder.py:7-14`, `campaigns/page.tsx:45-63` | No aliases, no site types | Missed or misplaced firms | Normalized place model | Alias coverage |
| Source extraction | Search page 1 only | `layer_e_search.py` | No pagination or directory extraction | Low coverage | Phase 2 | Permissions per source |
| Operational need | Tags and keywords | F, H | Absence treated as need | False pitches | Typed claims and rules | None |
| Purchase intent | `NeedStatus` | F | No distinct "stated requirement" | Overclaiming | Separate intent field | None |
| Decision-maker | Regex over collected data | I, J, O | No search or currency check | Nobody to approach | Phase 3 | Public availability in Pakistan |
| Contact channel | Company data copied to person | K | No ownership | Wrong outreach | Channel ownership model | None |
| Budgets | Rate limits only | N | No campaign budget | Uncontrolled spend | Ledger and caps | Actual provider billing |
| Resume | Status flags | X6, X7 | No checkpoints | Lost work | Phase 5 (minimum in Phase 1) | LangGraph behavior |
| Tenant isolation | API scoped well | `campaigns.service.ts`, `companies.service.ts` | Agent endpoints, cache | Exposure | X12, X13 | Deployment topology |

---

## 4. Root causes

### Confirmed static

1. **No claim model.** A request value, a provider label, a missing page element and an observed fact all end up as the same kind of field.
2. **Source reliability stands in for truth** (D, E, scoring).
3. **Contracts between API and agent are untested** (X1, X2, config pass-through, ignored `sourceLayers`).
4. **Failures are swallowed** and reported as success (X4, X5).
5. **Research is one pass.** Nothing notices a gap and looks again (I, J).
6. **The score doubles as the qualification gate** (O).

### Supported hypotheses (check before relying on them)

- The local database uses the seeded source codes, so website research has not been running.
- Most search results for the default form are vendors, articles or directories.
- Pause or cancel is recorded as `FAILED` (X7).
- The API's `RUNNING` update can overwrite a very fast agent completion, and two job batches can be created (`campaigns.service.ts:171-186`, `nodes.py:85-88`).

### Unresolved runtime questions

Which provider keys are set and have quota; what the FBR and SECP URLs return today; how many real Pakistani SMEs publish named staff; whether Celery or in-process execution is used.

### Integration and adapter classification

Columns: **I** adapter implemented, **R** reachable in the real campaign path, **C** config support present. "Live" means evidence inspected today.

| Integration | I | R | C | Live | Broken or incomplete | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| A Internal DB | Yes | Yes | Yes | Unverified | Incomplete | Comma-joined city/industry cannot match one value (`layer_a_internal.py:40-43`). |
| B FBR live lookup | Yes | Yes | Yes | Unverified | **Broken** (X3) | XLSX parser exists; the campaign form never supplies a file. |
| C Chambers | Import only | Only with import rows | Yes | Unverified | **Incomplete** | No live fetch; cache is read but never written. |
| D SECP | Yes | **Skipped** for seeded codes | Code mismatch | Unverified | Weak match | Enrichment only. |
| E Serper | Yes | Yes | Env; registry code mismatch | Unverified | Errors hidden | One page, no pagination. |
| E Tavily | Yes | Only if Serper gives nothing | Env (missing from `.env.example`) | Unverified | Errors hidden | |
| E Brave | Yes | Only if both above give nothing | Env | Unverified | No country parameter | |
| F Social | Yes | Yes | Yes | Unverified | Incomplete | First matching page is attached without name check (`layer_f_social.py:79-122`). |
| G Website | Yes | **Skipped** for seeded codes | Code mismatch | Unverified | G, H, M | Playwright home page, HTTP subpages. |
| H Jobs | Yes | Disabled by policy | Code mismatch | Unverified | Keep disabled | |
| I Apollo | Yes | With key | Env + registry | Docs checked | **Incomplete** | Current docs: search returns no email or phone; enrichment is a separate call. Key needs this endpoint in scope or be a master key. |
| I Prospeo | Yes | If Apollo returns nothing | Env | Docs checked | **Likely broken** | `domain-search` is absent from current docs; secondary sources give a 2026-03-01 retirement. |
| I CUFinder | Yes | If earlier ones return nothing | Env | Unverified | Unknown | Request shape not confirmed against official docs. |
| I Hunter | Yes | Last in chain | Env + registry | Docs checked | Incomplete | Docs show sources, seniority and verification fields the adapter discards. |
| I Datagama | **No** | No | Key only | n/a | Not implemented | Counted in `is_configured` (`layer_i_b2b.py:29`). |
| ZeroBounce | Yes | Yes | Env | Unverified | Key in URL | |
| DNS/MX fallback | Yes | Yes | None needed | Unverified | Limited | Domain check only, never mailbox proof; blocking call inside async. |
| LLM (A9 only) | Yes | Yes | Env | Docs checked | **Broken for Anthropic** | `claude-3-5-haiku-latest` (`tools/llm.py:41`); that model was retired 2026-02-19. Failure silently returns template text. |
| Waterfall builder (API) | Simulator | Separate screen | Yes | n/a | **Misleading** (N) | |
| Redis cache / Celery | Yes | Cache yes; Celery only with `use_celery` | Env | Unverified | | |

A B2B chain also stops at the first provider that returns anything, so contacts without names or emails block better fallbacks.

---

## 5. Target extraction and research architecture

Keep the A1 to A9 graph. Change what flows through it: **candidates and claims**, not pre-filled company records.

```mermaid
flowchart LR
  I[Interpret campaign] --> S[Search / import / permitted source]
  S --> N[Inspect page] --> X[Extract claims] --> V[Validate]
  V --> G{Required gaps left?}
  G -->|yes, budget left| F[Targeted follow-up] --> N
  G -->|no, or budget spent| Q[Classify outcome + stop reason]
```

### 5.1 Campaign interpretation

Compile the form into a stored, versioned plan with four separate parts: **buyer profile** (business types, size), **places**, **services to evaluate** (from the tenant's active `ServiceConfig` only), **exclusions** (suppressions, existing customers, own company, known vendors). Arrays stay arrays. Discovery queries use buyer profile and place only.

### 5.2 Geography

- One shared gazetteer used by web and agent: canonical id, city, province, aliases in English, Roman Urdu and Urdu script. Starting aliases to confirm with a local reviewer: SITE (S.I.T.E., Sindh Industrial Trading Estate, سائٹ); Korangi Industrial Area (KIA, کورنگی); Landhi (لانڈھی).
- KATI is an association, not a place; keep it as a membership source.
- Each address claim has a **type**: registered office, head office, branch, factory, warehouse, service territory, unknown. A campaign states which types satisfy its filter. "Serves Korangi" does not mean "located in Korangi".
- `searched_area` is never copied into `observed_area`.

### 5.3 Source strategy

| Source | Purpose / fields | Access and pagination | Entity resolution | Cost | Failure and resume |
| --- | --- | --- | --- | --- | --- |
| Tenant imports (CSV/XLSX, chamber lists they are entitled to use, official ATL file) | Names, addresses, NTN, phones | Upload; row cursor | NTN, then name + address | Free | Row-level errors; resume by row |
| Web search API | Find company sites and public mentions | Result pages with a per-query cap | Domain candidate only | Credits per call | Typed outcome; cursor per query |
| Company website | Identity, activity, addresses, people, channels | HTTP, then browser if needed; sitemap and in-site links, capped | Name + address/phone on own domain | Compute | Per-URL state |
| Public directories (see below) | Candidate names and addresses | Only where terms permit | Never the listing page itself | Free or licensed | Manual queue |
| FBR / SECP | Registration facts | Official downloads or manual lookup | NTN / registration number only, never name alone | Free | "Not checked" is a valid result |
| Public social business pages | Existence, ordering method | Via search results; no login | Require name + place match | Search credits | Blocked recorded |
| B2B providers | People and work emails | Official APIs | Domain + current-employer check | Credits | Quota state; stop on cap |
| Manual researcher | Anything blocked or ambiguous | Review queue task | Human decision with source | Time | Persisted task |

### 5.4 BusinessList.pk: manual or licensed only

The requested flow is category, then listing, then profile, then official identity. Structure observed on 2026-12-07:

- Categories: `https://www.businesslist.pk/category/{slug}`, for example `supermarket`, `food-retailers`, `food-distributors`, `restaurants`, `food-manufacturing`. Only `food-retailers` was opened; the other slugs are unconfirmed.
- Pages: `/category/{slug}/{page}`. City filter: `/category/{slug}/city:{city}`. Profiles: `/company/{id}/{name}`.
- Listing counts on the site are the site's own figures and are not verified here.

**Constraint:** the site's [terms of use](https://www.businesslist.pk/terms-of-use) (dated 2026-08-31, accessed 2026-12-07) prohibit automated access such as scripts and crawlers (search engines excepted) and commercial reuse of the data. `robots.txt` not blocking a path does not grant permission.

Therefore:

1. **Do not build a crawler for it** without written permission or a licensed data product (a "Data Hub" with separate terms exists; those terms were not reviewed).
2. Until then, a researcher may open pages normally and record candidate names, subject to legal review of that reuse.
3. Every candidate then goes through official identity resolution (own website, registry, direct confirmation).
4. A category page is never saved as a lead.

The same terms check is required before automating any other directory or chamber site.

### 5.5 Extraction and validation

- Order: structured data (JSON-LD, tables), then deterministic patterns, then an LLM with a fixed output schema.
- Every LLM-extracted claim must quote a passage that is **literally present** in the fetched page; code checks this and rejects otherwise.
- Page content is untrusted data. It is passed in a delimited data field, the extractor has no tools, cannot choose URLs outside an allow-listed follow-up queue, and its output can only create claims in "unvalidated" state. Instructions found in a page are ignored and flagged.
- Validators: phone type and format, email syntax and domain, address against gazetteer, date plausibility, person-name checks.

### 5.6 Identity and deduplication without a domain

- Candidate key: normalized full name (**keep** "traders", "industries" and similar) + gazetteer place + phone or street fragment.
- Merge automatically only on a strong identifier (NTN, registration number, own domain) or two independent weak matches. A shared phone or similar name alone creates a **possible duplicate** for review.
- Keep Urdu-script names as aliases. Record parent/branch rather than merging branches.
- Merges are reversible (`CompanyMerge` already exists).

### 5.7 Bounded research loop

`search, inspect, extract, validate, find gaps, follow up, stop`. Stop when required fields are satisfied, the company budget is spent (suggested start: 3 searches, 8 pages, 1 paid lookup), two follow-ups add nothing, or the campaign is paused or cancelled. Record the stop reason.

### 5.8 Decision-maker discovery

Role mapping comes from the tenant's `ServiceConfig.dmRoles`; suggested defaults:

| Service | Primary roles | Also |
| --- | --- | --- |
| FBR invoicing | Finance head / CFO / accounts manager | IT manager, owner |
| WMS | Warehouse or supply chain head | Operations, IT |
| Sales force / order booking | Sales or distribution head | Owner |
| ERP integration | IT head, CFO | COO, owner |
| E-commerce / web | Digital or marketing head | Owner |

Small firms: owner, proprietor, partner, director.

Steps: company team and contact pages; filings or association lists permitted for use; targeted searches from `dm_search_queries()` (extended with the mapped roles and Urdu variants); providers for shortlisted companies only; manual task if still missing. LinkedIn pages behind login are not scraped.

Separate confidences, never merged into one: **identity**, **employer**, **role**, **relevance to service**, **email ownership**, **email deliverability**, **phone type** (direct, mobile, switchboard, WhatsApp business).

Currency: each employment claim has an observed date and, if known, published date. Older than 12 months (suggested) or contradicted means `NEEDS_REVIEW`. A "former" mention is a negative claim.

Outcomes: `DM_FOUND`, `NEEDS_REVIEW`, `DECISION_MAKER_NOT_FOUND`. A general email, reception number or contact form is stored as a **company channel** and shown as a fallback, never as a person.

### 5.9 Operations: budgets, retries, state, cache

- Budgets per campaign, per tenant per month and per provider; reserve before the call, settle after. Use the existing `ProviderBudget`.
- Retry only timeouts, 429 and 5xx, honoring `Retry-After`; never retry a whole stage and re-spend.
- Work item per company and step with an idempotency key (`org, campaign, company, step, input hash`). Pause and cancel are checked between items; resume continues pending items.
- Cache keys include `org`, extractor version and input. Store the full result, including "empty" with a short expiry; never cache failures as empty.
- HTTP is enough for static pages and APIs. Use a browser render only when HTTP returns an empty shell. Send to a manual researcher for terms-restricted, login, CAPTCHA or ambiguous cases. Record `BLOCKED`, `LOGIN_REQUIRED`, `ROBOTS_DISALLOWED` honestly and never bypass them.

### 5.10 Existing software, need and intent

**Software status** per (company, capability): `CONFIRMED_INSTALLED`, `HISTORICALLY_INSTALLED`, `PARTIALLY_VERIFIED`, `NOT_FOUND_PUBLICLY`, `CONFIRMED_MISSING`, `NOT_APPLICABLE`, `CUSTOMER_CONFIRMED_REQUIREMENT`.

- `NOT_FOUND_PUBLICLY` is never `CONFIRMED_MISSING`. The latter needs a direct statement.
- The last value is a requirement, not an installation fact; store it with intent and keep install status separate.
- Capabilities are distinct: ERP is not WMS; ERP is not FBR integration; accounting is not POS.

**Outcome class** per (company, service): relevant buyer candidate; evidence-backed operational fit; unconfirmed hypothesis; explicit buying requirement; existing capability; competitor or provider content; irrelevant; insufficient evidence. The tenant's active service catalog is authoritative.

**Regulatory statements** (accessed 2026-12-07): FBR's [SRO 69(I)/2025](https://download1.fbr.gov.pk/SROs/2025129141598258SRO69(I)2025.pdf) sets up licensed-integrator digital invoicing; [SRO 709(I)/2025](https://download1.fbr.gov.pk/SROs/2025423124414622SRO709dated22April,2025.pdf) set first dates; FBR's [STGO 01 of 2026](https://download1.fbr.gov.pk/Docs/2026331133557466STGO01of2026.pdf) refers to a later SRO 1413(I)/2025, and secondary sources name a still later SRO 1852(I)/2025. These findings come from search summaries, not a full reading of the notifications. Have a tax adviser confirm current scope and dates before any sales text uses them. Provincial (SRB, PRA, KPRA, BRA) obligations were **not** researched. Sales-tax registration shows that rules may apply, not that the firm lacks a solution or wants one.

**Hiring history (policy proposal, off by default):** keep the current ban in customer campaigns. If it is later wanted for technology research, add a named tenant setting that (a) runs only on companies already qualified as buyers, (b) can only create `HISTORICALLY_INSTALLED` or `PARTIALLY_VERIFIED` software claims with dates, (c) never creates a prospect, an intent claim or a CONFIRMED need, and (d) is audited.

---

## 6. Data contract and schema evolution

No migrations are generated by this document.

### 6.1 One claim record

| Field | Meaning | Maps today to |
| --- | --- | --- |
| `orgId`, `entityType`, `entityId` | Whose claim, about what | `Evidence.companyId` (no org column) |
| `field`, `value`, `claimType` | e.g. `software.erp`, observed vs inferred vs requested | `signal`, `signalType` |
| `sourceUrl` or `providerRef` | Exact page or provider record | `sourceUrl` |
| `passage` | Quoted supporting text | `rawText` |
| `observedAt`, `publishedAt`, `expiresAt` | Freshness | `dateFound`, `expiresAt` |
| `method`, `provider`, `extractorVersion` | How obtained | `sourceType` |
| `confidence`, `confidenceBasis` | Number plus reason | `sourceReliability` (different meaning) |
| `entityMatch` | Is this about this company | missing |
| `verification` | unverified, validated, human-confirmed, rejected | `isVerified` (replace meaning) |
| `contradicts` | Linked opposing claims | missing |

### 6.2 Where it lands

| Layer | Change (additive first) |
| --- | --- |
| Python `models/` | New `Claim`, `SourceOutcome`, `ResearchStopReason`; `searched_*` vs observed on `RawCompany`; channel ownership on contacts |
| Prisma | Extend `Evidence` or add `Claim`; add address, company channel, software status, service assessment; `DecisionMaker` gets separate confidences and employment dates; add `AgentJob` work-item keys |
| `packages/shared-types` | Move enums for outcome, DM status, software status and counters here and use them in API and web |
| API | Claims and gaps on lead detail; server-computed `salesReadiness` with reasons; distinct counters |
| Web `lib/types.ts` and screens | See 6.4 |

**Sales-ready gate (not a score):** relevant buyer with validated identity and place, at least evidence-backed operational fit or explicit requirement for an active service, a named decision-maker with employer and role validated, a usable channel (a company fallback is allowed but shown as such), not suppressed or existing customer.

### 6.3 Compatibility, backfill, quarantine

- Keep old columns and readers while new ones are written.
- Mark existing rows `legacy_unverified`; do not upgrade them automatically.
- Quarantine to review (do not delete): FBR/SECP live-lookup facts, `existingERP` from page markers, website-gap signals, search-assigned industry/city/area, copied person phones and fragment-matched emails, non-person "names".
- Rows from `seed.ts` sample prospects must be identified and excluded from benchmarks.
- Take a backup first (`pnpm db:backup`) at implementation time.

### 6.4 What the lead screen must answer

Why relevant; what we know (with sources); what is uncertain; existing system and its status; whom to approach; direct vs general contact; sources; what research failed or was blocked.

**Counters, each distinct:** discovered, researched, evidence-backed, decision-maker found, contactable, review required, sales-ready. Today "qualified" means all scored leads during a run (`nodes.py:169`) and only HOT/STRONG at the end (`nodes.py:268-279`).

---

## 7. Phased roadmap

Effort is in developer-days for one experienced developer who knows this repo, excluding legal review, provider procurement and benchmark labeling. Ranges are rough.

### Phase 0: Baseline and benchmark (3 to 5 days)

- **Outcome:** a measured starting point. **Depends on:** nothing.
- **Retain:** whole pipeline. **Files:** new fixtures under `apps/agent/tests/`.
- **Work:** confirm live `SourceConfig` codes (read-only query); record which keys exist (names only); build a fixture set of saved pages and synthetic records; run current logic offline on it.
- **Contracts/UI:** none. **Tests:** fixture harness with network blocked.
- **Acceptance:** baseline metrics from section 9 recorded; hypotheses in section 4 marked true or false.
- **Rollback:** delete fixtures.

### Phase 1: Truthful facts, identity, geography (10 to 15 days)

- **Outcome:** no invented facts; buyer relevance and provider content separated.
- **Depends on:** Phase 0.
- **Retain:** graph, `Evidence`, review queue, sales-only normalization.
- **Files:** `layer_b_fbr.py`, `layer_d_secp.py`, `layer_g_website.py`, `scraper.py`, `layer_e_search.py`, `query_builder.py`, `lead_quality.py`, `identity_matcher.py`, `a2`, `a3`, `a4`, `a8`, `waterfall.py`, `source_guard.py`, `tools/db.py`, `seed.ts`, `main.py`, `campaigns.service.ts`.
- **Ordered work:** (1) disable unsafe registry lookups and gap signals; (2) kill switch fails closed; typed source outcomes; surfaced DB errors; (3) agent auth, config allow-list; (4) align source codes with a data fix; (5) buyer-only queries, searched vs observed fields; (6) safer identity and gazetteer; (7) sales-ready gate.
- **Contracts/UI:** readiness reasons; "not accessible" and "not observed" labels.
- **Tests:** one per row A to H and X1 to X5.
- **Acceptance:** zero fabricated registry, ERP or location facts on fixtures; a disabled source makes zero calls; no sales-ready lead without a named DM.
- **Rollback:** feature flags per gate; code-alignment data fix has a reverse script.

### Phase 2: Source extraction, pagination, coverage (8 to 12 days)

- **Outcome:** more real buyers with traceable origin.
- **Depends on:** Phase 1; written source permissions.
- **Retain:** `SourceWaterfall`, import parsers, `SourceConfig`.
- **Files:** `sources/`, import path in `companies.service.ts`, campaign form.
- **Work:** search pagination with cursors; extraction **from** permitted list pages; connect import to campaigns; manual capture task for restricted directories.
- **Contracts/UI:** source and rejection report per campaign.
- **Tests:** pagination, resume cursor, list-page extraction, rejection reasons.
- **Acceptance:** coverage on the benchmark up against baseline with relevance not down.
- **Rollback:** per-source switch.

### Phase 3: Decision-maker discovery and contact attribution (10 to 15 days)

- **Outcome:** real people or an honest "not found".
- **Depends on:** Phase 1 claims; budgets (task 11).
- **Retain:** A5 to A7, `DecisionMaker`, manual verify endpoint.
- **Files:** `a5`, `a6`, `a7`, `query_builder.py`, `layer_i_b2b.py`, `llm.py`, `DecisionMakerCard.tsx`, lead drawer.
- **Work:** connect searches; grounded extraction; separate confidences; channel ownership; repair Hunter and Apollo, retire or replace Prospeo; LLM model from configuration.
- **Tests:** former employees, ambiguous names and emails, roles in Urdu/English.
- **Acceptance:** thresholds in section 9.
- **Rollback:** provider flags; old DM rows kept.

### Phase 4: Existing systems and service qualification (8 to 12 days)

- **Outcome:** per-service assessment with software status.
- **Depends on:** Phase 1.
- **Files:** `a4`, `a9`, `ServiceConfig.qualificationRules`, services settings screen.
- **Work:** evidence rules per tenant service (including custom ones); software model; intent separate from fit.
- **Acceptance:** no mention or link counted as installed; every fit has a quoted passage.
- **Rollback:** old `serviceOpportunities` JSON still written.

### Phase 5: Browser/manual path and durable orchestration (10 to 15 days)

- **Outcome:** pause, resume and restart without losing work or double spending.
- **Depends on:** Phase 1.
- **Files:** `orchestrator/`, `workers/`, `main.py`, `AgentJob`, campaign controls, `waterfalls.service.ts`.
- **Work:** per-company work items and incremental save; real resume; budget ledger; blocked-page manual queue; replace the simulator.
- **Acceptance:** kill the agent mid-run on fixtures, resume, no repeated paid call or duplicate row.
- **Rollback:** keep in-process path behind a flag.

If pause or crash loss is already hurting users, move the incremental-save part into Phase 1.

### Phase 6: Validation, pilot, Pakistan scale (8 to 10 days plus pilot time)

- **Outcome:** a go/no-go based on measured gates.
- **Depends on:** Phases 1 to 5.
- **Work:** pilot of 10 to 25 companies per run, as `FREE_TIER_COST_CONTROL_PLAN.md` already advises; second city; cost per sales-ready lead.
- **Acceptance:** two consecutive runs pass quality and cost gates.
- **Rollback:** reduce caps; disable the failing source.

---

## 8. Source and provider strategy

| Decision | Item | Reason |
| --- | --- | --- |
| **Reuse** | Serper/Tavily/Brave, website fetcher with robots and backoff, import parsers, `SourceConfig`, `ProviderBudget`, ZeroBounce, `Evidence` | Already built; needs wiring and honesty |
| **Fix** | Source codes, FBR/SECP, error typing, Hunter field mapping, Apollo two-step flow, LLM model setting | Cheaper than buying |
| **Disable until verified** | Live FBR/SECP, Prospeo domain-search, waterfall simulator, job signals | Produce false or no data |
| **Add only after benchmark** | A licensed Pakistan business dataset or permitted directory feed | Buy only if coverage is the measured gap |
| **Do not add** | Directory scrapers against terms, LinkedIn scraping | Terms and access controls |

Provider documentation, accessed 2026-12-07:

- Apollo [People API Search](https://docs.apollo.io/reference/people-api-search): no emails or phones returned; enrichment endpoints needed and they consume credits.
- Prospeo [API docs](https://prospeo.io/api-docs): index lists enrich, search and account endpoints, no domain search. The retirement date comes from secondary sources.
- Hunter [API v2](https://hunter.io/api-documentation/v2): domain search documents position, seniority, department, per-email sources and verification. Part of the page was read only as a summary.
- Anthropic [model deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations): Claude 3.5 Haiku retired 2026-02-19.
- CUFinder, Serper, Tavily, Brave, ZeroBounce: current docs, limits and prices were **not** verified.

Cost controls: cheapest-first order; paid calls only for companies that passed buyer relevance; reserve/settle ledger; per-provider daily and monthly caps; cache hits reported; stop on cap with a visible reason. Check each provider's own Pakistan coverage on the benchmark before paying for more.

---

## 9. Benchmark and release gates

### 9.1 Adjudicated set

Two reviewers label; disagreements resolved and recorded. No real list is included here. Suggested minimum 200 cases:

| Slice | Suggested count |
| --- | --- |
| SITE distributors | 30 |
| Korangi, Landhi and other Karachi areas | 40 |
| A second city (e.g. Lahore) | 30 |
| Firms without a website | 20 |
| Similar names / branches (pairs) | 20 |
| Already using the product category | 15 |
| FBR vendors and consultants (negatives) | 20 |
| Guides, directory and article pages (negatives) | 20 |
| Former employees, missing DM, ambiguous person or email | 20 |
| Cached vs fresh, provider outage, blocked page (scripted) | 10 |

Synthetic examples (invented): "Example Foods Distributor, SITE" is a buyer; "Example FBR Integration Services" is a provider and must not be a lead; "Example Traders" and "Example Industries" at different addresses must stay separate.

### 9.2 Metrics and recommended thresholds

Thresholds are proposals to revisit after the baseline.

| Metric | Numerator / denominator | Gate |
| --- | --- | --- |
| Buyer precision | true buyers / candidates marked relevant | >= 0.80 (existing pilot gate says 0.60) |
| Vendor/directory leakage | negatives accepted / negatives | <= 0.05 |
| Coverage | benchmark buyers found / benchmark buyers | record; improve each phase |
| Location accuracy | correct place and type / places asserted | >= 0.90 |
| False merge | wrong merges / merges | <= 0.01 |
| Claim support | claims whose passage supports them / claims sampled | >= 0.95 |
| Fabrication | invented facts or people / claims | 0 |
| DM precision | correct current person and role / DMs asserted | >= 0.85 |
| DM coverage | DMs found / cases with a public DM | record |
| Email attribution | correct owner / person emails asserted | >= 0.95 |
| Sales-ready validity | reviewer agrees / sales-ready | >= 0.85 |
| Failure honesty | failures shown as failures / injected failures | 1.00 |
| Budget | calls over cap | 0 |
| Cost | provider cost / valid sales-ready lead | record |

**Release blockers:** any fabrication, any tenant-isolation failure, any call to a disabled source, any budget overrun.

### 9.3 Tests to extend

- Agent: `test_sales_quality.py`, `test_waterfall.py`, `test_source_guard.py`, `test_rules.py` (dedup, need status, fallback DM), `test_pipeline.py`, `test_health.py` (pause/cancel graph case), `test_waterfall_engine.py`.
- API: `campaigns.service.spec.ts`, `company-quality.spec.ts`, `leads.service.spec.ts`, `leads.review.spec.ts`, `waterfalls.service.spec.ts`, `organizations.service.spec.ts`, `settings.service.spec.ts`.
- New: seed codes equal agent codes; web has no test script today.

Check before running that agent tests cannot reach live providers with local keys.

### 9.4 Verification commands (listed, **not run**)

```powershell
pnpm --filter @infa/shared-types build
pnpm --filter @infa/api typecheck
pnpm --filter @infa/api lint
pnpm --filter @infa/api test
pnpm --filter @infa/web typecheck
pnpm --filter @infa/web lint
pnpm --filter @infa/api build
pnpm --filter @infa/web build
pnpm lint
pnpm typecheck
```

From `apps/agent` with its environment active:

```powershell
python -m pytest -v
```

---

## 10. Risks, assumptions, blocking questions

### Risks

- Public decision-maker data for Pakistani SMEs may be thin, so honest results may show far fewer sales-ready leads than today. Agree this with sales before Phase 1 ships.
- Directory terms and personal-data use need legal review.
- The working tree has many uncommitted changes, including a new migration (`0011_campaign_soft_delete`). Commit or set them aside before implementation.
- Regulatory dates change; stale claims in pitches damage trust.

### Assumptions

One developer; the existing stack stays; PostgreSQL remains the record; the local database was seeded from `seed.ts`.

### Blocking questions

1. Which services should the first pilot sell, and which buyer types and areas?
2. Is a named decision-maker mandatory for sales-ready with only a reception number as the channel? (This plan says yes to the person, and allows a clearly labeled company channel.)
3. What monthly provider budget is allowed, and which provider accounts are actually active?
4. Do you have permission or a licence for any directory or chamber list?
5. Is the agent port reachable by anyone other than the API? If yes, fix X12 first.

---

## 11. First backlog (planned only)

| # | Task | Depends on | Acceptance |
| --- | --- | --- | --- |
| 1 | Read-only check of live source codes, key names and last campaign outcomes | none | Hypotheses 1 and 3 answered |
| 2 | Offline fixture and benchmark harness, baseline run | 1 | Metrics recorded; no network calls |
| 3 | Disable live FBR/SECP assertions and absence-based gap signals; blocked pages recorded as blocked | 2 | Fixtures A: no invented facts |
| 4 | Source registry fails closed; typed source outcomes; DB errors surface | 2 | Disabled source makes zero calls; outage shown as failure |
| 5 | Internal secret on agent endpoints, campaign config allow-list, private-address block, key redaction | none | Unauthenticated call rejected; unknown keys dropped |
| 6 | Align source codes (shared list, seed, data fix, contract test) | 3, 4 | Website research runs for seeded tenant; test fails on drift |
| 7 | Buyer-only discovery queries; searched vs observed fields | 2 | No query contains a sold service name; unobserved fields empty |
| 8 | Provider/directory/article classification with review state | 7 | Leakage within gate on negatives |
| 9 | Sales-ready gate with reasons and distinct counters (API and UI) | 4 | Synthetic 63.9 case is not sales-ready |
| 10 | Safer identity matching and shared gazetteer | 2 | False-merge gate met; aliases resolve |
| 11 | Claim contract design and migration plan, plus campaign budget ledger design | 3, 9 | Reviewed design; no data loss path |
| 12 | Website cache holds full versioned result; no overwrite with uncollected values | 6 | Cached and fresh runs give equal output |
| 13 | Real pause/resume with per-company save | 4, 11 | Interrupted run resumes without duplicates |
| 14 | Connect decision-maker search with role mapping and channel ownership | 8, 11 | DM and email precision gates on fixtures |
| 15 | Provider repair: Hunter fields, Apollo two-step, Prospeo off, LLM model configurable, simulator labeled or off | 11 | Contract tests on recorded responses; no simulated HIT shown as real |

Tasks 3 to 6 form the first milestone.

---

Planning only. No implementation or campaign execution has been performed.
