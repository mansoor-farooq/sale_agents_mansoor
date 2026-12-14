# INFA Sales Agent Team — Complete Live UI Evidence & Gap Audit Report

- **Audit Timestamp:** 2026-12-10 (Asia/Karachi)
- **Browser Used:** Antigravity Internal Browser (live visual walkthrough on `http://localhost:3000`)
- **Services Live-Verified:**
  - **Web App (`apps/web`):** `http://localhost:3000` (`HTTP 200`)
  - **NestJS API (`apps/api`):** `http://127.0.0.1:3001/api/health` (`status: ok`, `database: up`)
  - **FastAPI + LangGraph Agent (`apps/agent`):** `http://127.0.0.1:8001/health` (`status: ok`, `agent_graph_ready: true`, in-process fallback active while `redis_reachable: false`)
- **Automated Test Suites Independently Run:**
  - Agent (`pytest -q`): **`255 passed`** (exit code `0`)
  - API (`npx jest`): **`19/19` test suites, `107/107` tests passed** (exit code `0`)
- **Paid External API Calls Used During Audit:** **`0`** (zero paid search, enrichment, or verification credits consumed)
- **Screenshot Folder:** `E:\sale_agents\proof\antigravity_internal_browser_audit\` (20 verified PNG screenshots)

---

## 1. Live Extraction Test on Your 2 Requested FMCG Websites (via Sales UI `/companies`)

Both websites you provided were tested live inside the Sales Agent Team UI (**Companies → Research a company website**) with **0 paid API calls**:

### 1.1 `https://fusionbeverages.com.pk/`
- **Screenshot:** `antigravity_internal_browser_audit/15_live_extract_fusionbeverages.png`
- **Crawl Status:** `COMPLETE · paid API calls 0`
- **Extracted Public Contacts (3 real emails, 100% source-backed):**
  1. **Email:** `info@fusionbeverages.com.pk`
     - *Observed passage:* `...Email us info@fusionbeverages.com.pk customercare@fusionbeverages.com.pk Head Office Suite No. 411, City Center 4th Floor, Plot No...`
     - *Source URL:* `https://fusionbeverages.com.pk/`
  2. **Email:** `customercare@fusionbeverages.com.pk`
     - *Observed passage:* `...Email us info@fusionbeverages.com.pk customercare@fusionbeverages.com.pk Head Office Suite No. 411, City Center 4th Floor, Plot No.`
     - *Source URL:* `https://fusionbeverages.com.pk/`
  3. **Email:** `careers@fusionbeverages.com`
     - *Observed passage:* `...Send your CV at: careers@fusionbeverages.com Contact Us We welcome your questions, ideas, and opportunit...`
     - *Source URL:* `https://fusionbeverages.com.pk/`
- **Verdict:** **PASS** — Real business emails and head-office context extracted cleanly from the live site with zero fabrication and zero paid credits.

### 1.2 Second FMCG Store (`https://youngsbazar.com/`)
- **Screenshots:** `antigravity_internal_browser_audit/16_live_extract_fmcg_bazar_store.png` and `16b_host_verified_final_step.png`
- **Company Name Extracted:** `Young's Bazar`
- **Crawl Status:** `COMPLETE · paid API calls 0`
- **Extracted Public Contacts (real email + phone found across 7 crawled pages):**
  - **Email:** `customercare@youngsbazar.com`
  - **Phone:** `0333-0329693`
  - **Pages Crawled & Cited:** `/`, `/categories/mayonnaise`, `/categories/toppings-and-syrups`, `/categories/youngs-original-mayonnaise`, `/categories/creamy-mayo`, `/categories/real-mayonnaise`, `/categories/olive-oil-mayonnaise`
- **Verdict:** **PASS (with UI deduplication gap noted in §3.5)** — Real email and Pakistan mobile number extracted accurately with zero paid credits, though the card lists the same footer email/phone once per crawled page (14 rows instead of 2 deduplicated rows).

---

## 2. Feature-by-Feature UI Audit & Capabilities Inventory

| # | Screen / Route | Screenshot Proof | Implemented Capabilities | Live UI Audit Result |
|---|---|---|---|---|
| 1 | **Login (`/login`)** | `01_login_page.png` | Email/username + password sign-in, MFA challenge support, `httpOnly` JWT cookie session, automatic role-based redirect | **PASS** — Signed in cleanly via real form submission and redirected to `/dashboard` |
| 2 | **Executive Dashboard (`/dashboard`)** | `02a_dashboard_kpis.png` | 8 live KPI cards (Total Businesses `32`, Sales-Ready Leads `24`, Hot Leads `0`, New Today `0`, Karachi Leads `32`, Verified Contacts `0`, Awaiting Review `32`, Jobs Running `0`), Service Opportunity Breakdown, Score Distribution (`STRONG 24`, `POTENTIAL 8`), Pipeline Funnel | **PASS** (1 KPI counter mismatch noted in §3.5) |
| 3 | **Phase 5 Pilot Campaign Reconciliation (`/dashboard`)** | `02b_dashboard_pilot_reconciliation.png` | Compares each recent non-deleted campaign's persisted `totalQualified` counter against organization-scoped linked `Lead` rows and flags `MATCH` vs `REVIEW` variance | **PASS** — Live table rendered all 3 tenant campaigns (`+8 REVIEW`, `0 MATCH`, `-3 REVIEW`) |
| 4 | **Daily Sales Workbench (`/workbench`)** | `03a_workbench_tasks.png`, `03b_workbench_deals.png`, `03c_workbench_suppressions.png` | Overdue/Due-Today KPIs, Schedule Follow-Up/Call/Meeting form, idempotent Completed-Task-to-Deal conversion (`COMPLETED -> CONVERTED`), Deals tab, Suppression / Opt-Outs (DNC) registry | **PASS** — All 4 tabs and forms render cleanly with 0 console/API errors |
| 5 | **Leads Workspace (`/leads`)** | `04_leads_list_sales_rep_scope.png` | Multi-filter lead table, verification tabs (`Verified`, `Likely valid`, `Needs review`), tenant + role-scoped visibility (`SALES_REP` sees only assigned leads) | **PASS** — Properly returned `0` unassigned leads for `SALES_REP` (1 background 403 noted in §3.5) |
| 6 | **Companies Directory & Coverage Map (`/companies`)** | `05_companies_directory_32_records.png` | Karachi area coverage SVG map, area/industry/evidence filters, CSV import with duplicate hold-for-review, JSON directory export | **PASS** — Loaded 32 tenant records, coverage map, and filters with 0 errors |
| 7 | **Crawl Policy & SSRF Protection (`/companies`)** | `06_companies_website_preview_blocked_policy.png` | Blocks loopback, private IPs, non-web ports, and disallowed targets before fetching; reports explicit policy reason | **PASS** — `http://127.0.0.1:8001` cleanly rejected with `NOT_ALLOWED · non_web_port · paid API calls 0` |
| 8 | **Zero-Cost Public Website Contact Extractor (`/companies`)** | `07_companies_website_preview_python_org.png`, `15_...png`, `16_...png` | Crawls up to 8 public pages (`/contact`, `/about`, `/team`, `/leadership`), extracts source-backed emails/phones + timestamps + excerpts with 0 paid API calls | **PASS** — Verified live on `python.org` and both user-supplied Pakistan FMCG websites |
| 9 | **Company Detail & Data Quality Gate (`/companies/[id]`)** | `08_company_detail_search_gap_record.png` | Completeness score (`44%`), Data Quality Gate warning banner when verification is missing/stale, tech-stack signals, linked leads | **PASS** — Honest quality warning displayed (`"This record is not a 100% verified company profile"`) |
| 10 | **Lead Detail, Free Enrich & Rep Assignment Gate (`/leads/[id]`)** | `09_lead_detail_unassigned_rep_gate.png` | Slice 1 `POST /leads/:id/enrich` + polling status + same-`leadId` persistence + Slice 2 assignment gate hiding `Refresh / Enrich` and denying unassigned `SALES_REP` access | **PASS** — Unassigned `SALES_REP` received clean `"Unable to load lead or access denied for your role."` and `Refresh / Enrich` stayed hidden |
| 11 | **Pipeline Kanban (`/pipeline`)** | `10_pipeline_kanban.png` | 10-stage horizontal Kanban (`DISCOVERED` → `WON`/`LOST`) with drag/stage controls scoped to user role | **PASS** — All 10 columns rendered cleanly, zero overflow on desktop |
| 12 | **Analytics & Governance (`/analytics`)** | `11_analytics_metrics.png` | Decision-maker reachability, verified email/phone %, source health, waterfall ROI, signal counts (`56 Signals`), service & city charts | **PASS** — Honest `0%` DM/verified metrics shown (no inflated numbers) |
| 13 | **Security Settings (`/settings/security`)** | `12_settings_security.png` | Current-password-verified password change & `Revoke Prior Sessions` token invalidation | **PASS** — Both security cards rendered with 0 errors |
| 14 | **RBAC Route Guards (`/campaigns`, `/review-queue`)** | `13_rbac_campaigns_redirect.png`, `14_rbac_review_queue_access_denied.png` | Prevents `SALES_REP` from opening admin/researcher campaign & review-queue screens | **PASS** — Displayed access-denied notice and redirected cleanly to `/dashboard` |
| 15 | **Mobile Responsive Layout (`390x844`)** | `../ui_audit_2026_12_10/14_mobile_responsive_dashboard_390x844.png` | Collapsible rail sidebar & stacked KPI cards on mobile screens | **PASS** — `horizontal_overflow: false` verified |

*(Note on Company-Admin-only screens: `/campaigns` interior, `/review-queue` interior, `/services`, `/settings/users`, and clicking `Refresh / Enrich` on an admin/assigned lead were verified via code + 362 automated tests + RBAC guard checks. Per safety rules, `.env` secrets and existing admin passwords were not read or altered; share a local Company Admin test login anytime to append interior admin screenshots.)*

---

## 3. Root-Cause Gap Analysis (Why Past Search Queries & Company Discovery Missed Real FMCG Buyers)

We audited all **3 campaigns**, **32 companies**, and **32 leads** currently stored in `InfoTechSolutions.com.pk`:

### 3.1 GAP 1 (Critical) — Search Query Pollution Returned 0/32 Real Buyer Company Websites
All 32 existing company records came from `LAYER_E_SEARCH` (`32/32`), and **0 out of 32** are actual official domains of target Pharmaceutical/FMCG buyer companies:
1. **12 of 32 (37.5%) are ERP / FBR Software Competitors' SEO Blogs:**
   - Domains ingested as "Pharmaceuticals" leads: `taxjar.pk`, `lightclouderp.com`, `tmrc.com.pk`, `bacoconsultants.com`, `di.wisesolutions.pk`, `eyeconconsultant.com`, `ezinvoice.pk`, `einvoicing.faubix.com`, `naturetech.ltd`, `finsmart.pk`, `logiclinksystem.com`, `mantechit.com`.
   - **Why it happened:** Campaign `serviceKeywords` fed **your own software product descriptions** (`"FBR Digital Invoicing"`, `"Automated FBR POS/DI API integration"`, `"Manual Excel or legacy ERP billing workflow"`) into web search queries. Search engines naturally returned **other software vendors selling FBR invoicing**, and A8 scored them `70.08 STRONG / QUALIFIED`!
2. **9 of 32 (28.1%) are Job Boards & Third-Party Trade/Contact Aggregators (with Junk Sentry Emails):**
   - Real companies (*Bosch Pharmaceuticals*, *Geofman Pharmaceuticals*, *Brookes Pharma*, *Berger Paints*, *Hoechst Pakistan*, *Texchem Pakistan*) appeared in search snippets, **but** the pipeline saved the **aggregator's domain** (`panjiva.com`, `es.panjiva.com`, `importgenius.com`, `rocketreach.co`, `cbinsights.com`, `jobs.khanewal.com.pk`, `pakistanjobs.pk`, `allpakistanjob.com`, `layboard.in`) as the company website!
   - Worse, scraping those aggregator pages pulled **Sentry error-tracking addresses** (`3206479cac1647c5806f9bd73b0c506b@sentry2.panjiva.com`, `46d30c1e6807fe0657328bd6f05515e6@o4506146167652352.ingest.us.sentry.io`) and template placeholders (`hello@company.com`, `ali@company.pk`) into `Company.mainEmail`.
3. **11 of 32 (34.4%) are Real-Estate Portals, Stock Screeners, GPS Sites & Unrelated Articles:**
   - Domains: `milkiyat.com`, `list.com.pk` (industrial plots for sale in Korangi), `latitude.to` (GPS coordinates of Korangi), `investing.com` / `uk.investing.com` (stock screeners), `ict.edu.pk`, `haystonelegal.com`, `defconlevel.com`, `dental-tribune.com`, `dra.gov.pk`, and `tavily.com`.
   - **Why it happened:** Broad geographic/industry terms (`"Korangi Industrial Area"`, 10–14 comma-joined industries in one string) without domain blocklists for job boards, real-estate portals, stock screeners, and B2B aggregators.

**Required Fix for Gap 1:**
- Separate **discovery queries** (buyer identity only: e.g. `"FMCG distributor" Karachi`, `"beverage manufacturer" Karachi`, `"food manufacturer" "Korangi"`) from **post-crawl opportunity keywords** (never put `"FBR Digital Invoicing software"` in A1 search queries!).
- Expand domain/aggregator blocklist in A1/A2 (`panjiva.com`, `importgenius.com`, `rocketreach.co`, `cbinsights.com`, `investing.com`, `latitude.to`, `milkiyat.com`, `list.com.pk`, `*jobs*.pk`, `layboard.in`, `tavily.com`) and reject `@sentry*.io` / `hello@company.com` / `ali@company.pk` telemetry/placeholder emails.

### 3.2 GAP 2 (High) — HTML `<title>` Saved as Company Name & Search Filters Stamped as Company Facts
- Legacy discovery saved article titles like `"Best FBR Digital Invoicing Software in Pakistan 2026"` and `"GPS coordinates of Korangi Industrial Area, Pakistan. Latitude: 24.8345..."` as `Company.name`, and stamped `"city": "Karachi"` + `"industry": "Pharmaceuticals"` onto every row from the campaign filter.
- **Current status:** Codex's new **Slice 2 + Company-Fit Extraction** fixes filter-to-fact fabrication for **Confirmed ICP** runs (requiring `OBSERVED` claims), **but** legacy unconfirmed campaigns still use the old waterfall, and the 32 historical rows remain in the DB.

### 3.3 GAP 3 (High) — 0 Named Decision Makers & 0 Assigned Leads Across All 32 Records
- `DecisionMaker` table has **0 rows** (`Total Decision Makers = 0` on `/analytics`) because aggregator/blog URLs have no `/team` or `/leadership` pages for actual buyers, and even on real Pakistan FMCG sites (like the two tested today), public pages usually publish `info@` / `customercare@` / `careers@` rather than named executive emails.
- All 32 leads have `assignedToId = null`, so `SALES_REP` users see `0` leads in `/leads`, `/workbench`, and `/pipeline` until a `SUPER_ADMIN` or `SALES_MANAGER` assigns leads.

### 3.4 GAP 4 (Medium) — Strict `E1` Gate Will Hold Most Real Pakistan FMCG Websites at `NEEDS_EVIDENCE`
- Currently in `eligibility.py`, rule `E1` requires **both** a JSON-LD/explicit `company.entity_type` claim **and** a first-party `"we operate/manufacture/distribute..."` sentence in visible text.
- Many real Pakistan FMCG websites (e.g., Shopify/WooCommerce stores or brochure sites like the two tested today) do not emit both simultaneously on crawled pages, meaning confirmed-ICP runs will safely park them in `NEEDS_EVIDENCE` and skip automatic A5–A7 contact extraction unless `E1` is calibrated after the 3–5 site pilot.

### 3.5 GAP 5 (Medium) — 5 Concrete UI / API Issues Caught During Live Browser Audit
1. **Duplicate Contact Rows in Website Preview (`/companies`):** On multi-page sites (seen live on Website 2: 14 rows across 7 pages), identical footer email/phone claims repeat once per crawled page instead of deduplicating by `(field, normalized_value)` with a count/list of source URLs.
2. **Background `403 Forbidden` on `/dashboard` for `SALES_REP`:** `dashboard/page.tsx:61` runs `api.getCampaigns({ limit: 5 })` whenever `user?.role !== 'READ_ONLY'`, causing two `HTTP 403` network errors on every Dashboard load for `SALES_REP` (should gate on `['SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER'].includes(user.role)`).
3. **Background `403 Forbidden` on `/leads` for `SALES_REP`:** Opening `/leads` triggers `GET /api/settings/services -> HTTP 403` for `SALES_REP`.
4. **Dashboard KPI Mismatch (`Awaiting Review = 32` vs `NEEDS_REVIEW = 8`):** On `/dashboard`, the **"Awaiting Review (`NEEDS_REVIEW queue`)"** KPI card displays `32`, whereas the **Pipeline Funnel** directly below it shows `NEEDS_REVIEW = 8` and `QUALIFIED = 24`.
5. **Pilot Reconciliation Variance (`+8` and `-3`):** `Karachi Four-Service Lead Verification` reports `Run-qualified: 24` vs `Linked lead rows: 32` (`+8 REVIEW`) because `Linked lead rows` counts **all** Lead rows (`24 QUALIFIED + 8 NEEDS_REVIEW = 32`) rather than only qualified Lead rows (or label should clarify total vs qualified), while `Test for oderbooker and FBR` (`3` vs `0`, `-3 REVIEW`) lost its `campaignId` linkage when later runs upserted/researched overlapping records.

---

## 4. Post-Option-1 Live Verification Addendum (2026-12-10 18:03 PKT)

All 4 build/test gates and live UI fixes from Option 1 were independently re-run and visually verified inside **Antigravity's Internal Browser** (`visited_origins: http://localhost:3000`, `0` paid API calls):

### Independent Build & Test Gates (All Green)
- **Agent (`pytest -q`):** `267 passed in 69.83s` (exit code `0`)
- **API (`npx jest`):** `Test Suites: 19 passed, 19 total` · `Tests: 108 passed, 108 total` (exit code `0`)
- **Web Typecheck (`pnpm --filter @infa/web typecheck`):** `tsc --noEmit` passed (exit code `0`)
- **Web Build (`pnpm --filter @infa/web build`):** `✓ Compiled successfully` · `✓ Generating static pages (25/25)` (exit code `0`)

### Live Browser Visual Verification (`proof/antigravity_internal_browser_audit/post_option1_fixes/`)
1. **Dashboard `Awaiting Review` KPI Fixed (`post_fix_01_dashboard_kpis.png`):** Now shows **`8`** (`NEEDS_REVIEW queue`), matching `Pipeline Funnel: NEEDS_REVIEW = 8, QUALIFIED = 24` (was `32` before Option 1).
2. **Zero `SALES_REP` Background `403`s on `/dashboard` & `/leads` (`post_fix_02_dashboard_reconciliation.png`, `post_fix_03_leads_no_403.png`):** `Active Campaigns` card is hidden for `SALES_REP`, `GET /api/campaigns` and `GET /api/settings/services` are no longer called for `SALES_REP`, and **zero `403 Forbidden`** or console errors occurred.
3. **Website Preview Deduplication Verified Live (`post_fix_04_dedup_bazar_store.png`, `post_fix_05_dedup_fusionbeverages.png`):**
   - Multi-page FMCG Bazar store dropped from **14 repeated rows → 2 unique rows** (1 email + 1 phone `0333-0329693`, `COMPLETE · paid API calls 0`).
   - `https://fusionbeverages.com.pk/` returned **3 unique public emails** (`careers@`, `info@`, `customercare@`, `COMPLETE · paid API calls 0`).
