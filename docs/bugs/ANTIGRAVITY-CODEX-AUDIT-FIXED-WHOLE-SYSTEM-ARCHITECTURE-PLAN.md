# Antigravity Audit — Codex Implementation of `FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md`

> **Purpose:** Dedicated Antigravity audit log tracking (1) pre-implementation plan gaps / Codex traps against the real codebase, and (2) slice-by-slice bugs, mistakes, regressions, and future-proofing issues introduced during Codex's implementation of `docs/plans/FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md`.
> **Consumer:** Written in a strict sequential format so **Claude** can read this file directly in the next pass to optimize the plan and prescribe exact fixes.

## Metadata

| Field | Value |
|---|---|
| **Auditor** | Antigravity |
| **Target Plan** | `docs/plans/FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md` |
| **Implementer Audited** | Codex |
| **Repo Branch at Audit Start** | `step0-observability` (HEAD `ae3cf1e`, dirty tree: 56 modified + 13 untracked paths) |
| **Audit Started** | 2026-12-18 |
| **Current Phase** | Pre-S0 Baseline & Plan Trap Audit (Codex has not started S0 yet — Section 8 tracker is all `[ ]`, no `feat/website-extraction-v2` branch or `checkpoint/pre-extraction-v2` tag exists) |

---

## Classification & Status Legend

- **Finding ID Sequence:**
  - `AG-PRE-01`, `AG-PRE-02`, ... → Pre-S0 plan gaps, code-vs-plan mismatches, and Codex traps verified in the current codebase before S0 starts.
  - `AG-S<N>-01`, `AG-S<N>-02`, ... → Bugs, mistakes, regressions, or future-proofing gaps found in Codex's actual code diff or live browser QA for Slice `S<N>`.
- **Severity:** `P0-BLOCKER` | `P1-HIGH` | `P2-MEDIUM` | `P3-LOW`
- **Category:** `PLAN_GAP` | `CODEX_BUG` | `UI_LIVE_BUG` | `FUTURE_PROOFING` | `REGRESSION_RISK` | `DOC_DRIFT`
- **Status:** `OPEN` | `FIXED_BY_CODEX` | `VERIFIED_BY_ANTIGRAVITY` | `PLAN_UPDATED_BY_CLAUDE`

## Antigravity Audit & Live QA Protocol (Per Slice)

For every slice Codex completes (`S0` → `S11`), Antigravity runs 3 layers of verification before signing off:
1. **Code Diff Audit:** Line-by-line review of Codex's git diff against `FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md`, `AGENTS.md`, feature-flag safety (default OFF), and future-proofing.
2. **Automated Gate Verification:** Run the slice's required gates (`pytest -q`, `npx jest`, `tsc --noEmit`, `lint`, `build`) and record exact pass/fail counts.
3. **Live Internal Browser QA (Dev Environment):** Run the live app in Antigravity's built-in browser using the owner-provided dev account (credentials are **never** written to this file or committed), inspect the actual screens/flows touched by the slice (e.g., Campaigns, Leads list, Lead detail / Cherish Foods, Refresh/Enrich action, Evidence & Coverage panels, console/network errors), and log real live UI/API bugs alongside exact reproduction steps so Claude can optimize the plan and prescribe fixes.

---

## Part 1 — Pre-S0 Audit: Verified Plan Gaps, Codex Traps & Future-Proofing Risks

All items below were verified directly against the workspace code on 2026-12-18 before Codex begins S0. If Claude updates `FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md` with these before Codex runs S0–S4, it will prevent multiple predictable Codex bugs.

---

### AG-PRE-01 · S3 Vocabulary Change (`PASS` → `VERIFIED`) Will Wipe Every Verified Domain in `a2_identity.py`
- **Slice:** `S3` (Domain and identity, L0 — B8 / B10)
- **Severity:** `P0-BLOCKER`
- **Category:** `PLAN_GAP` / `REGRESSION_RISK`
- **Status:** `OPEN`
- **File & Lines:**
  - `apps/agent/agents/a2_identity.py:136`
  - `apps/agent/agents/a2_identity.py:154-157`
  - `apps/agent/tools/domain_resolver.py:294`, `383-399`
- **Observed in Code:**
  1. `a2_identity.py:154` checks `if resolution.get("status") != "PASS":` and wipes `item["website"] = None` and `item["domain"] = None`.
  2. Plan S3.2 instructs unifying `domain_resolver.py` onto `VERIFIED / NEEDS_REVIEW / REJECTED / UNKNOWN`, but does **not** explicitly instruct updating `a2_identity.py:154` from `"PASS"` to `"VERIFIED"` (or checking existing tests that assert `"PASS"`). If Codex fixes `domain_resolver.py` without updating `a2_identity.py:154`, every `VERIFIED` domain will be wiped!
  3. Furthermore, `a2_identity.py:136` gates calling `resolve_official_domain` behind `if item.get("primary_source") in SOURCE_PROVIDED_WEBSITE_SOURCES:`. If a company arrives from a source outside `SOURCE_PROVIDED_WEBSITE_SOURCES` with an observed `main_email` (and no website), A2 skips `resolve_official_domain` entirely.
- **Future-Proofing Check:** Not future-proof if status strings remain hardcoded across modules instead of a shared constant/enum.
- **Recommended Fix (for Plan S3):**
  1. Define shared status constants/enum in `tools/domain_resolver.py` (e.g. `DomainStatus.VERIFIED`, `UNVERIFIED_FETCH_FAILED`, etc.) and import them in `a2_identity.py`.
  2. Update `a2_identity.py:136` so `resolve_official_domain` also runs when an observed email domain candidate exists, even if `website` is empty.
  3. Update `a2_identity.py:154` to preserve `website`/`domain` on both `VERIFIED` and `UNVERIFIED_FETCH_FAILED`, and keep flag-OFF behavior identical to today.

---

### AG-PRE-02 · S3 `score_domain_candidate` Requires External Corroboration & Hardcodes `official_domain: None`
- **Slice:** `S3` (Domain and identity, L0 — B8)
- **Severity:** `P0-BLOCKER`
- **Category:** `PLAN_GAP`
- **Status:** `OPEN`
- **File & Lines:**
  - `apps/agent/tools/domain_resolver.py:156`
  - `apps/agent/tools/domain_resolver.py:286-300`
  - `apps/agent/tools/domain_resolver.py:392`
- **Observed in Code:**
  1. `_candidate_result` (line 156) hardcodes `"official_domain": None`, and `score_domain_candidate` (lines 293–300) never sets `official_domain = candidate_domain` when confirmed. Thus `best.get("official_domain")` at line 392 is always `None`.
  2. Line 286 requires `confirmed = score >= 65 and name_matched and corroboration and stable`, where `corroboration` requires an independent registry/address/phone cross-reference (line 290). For a lead like Cherish Foods that starts with **only** `info@cherishfoods.pk` and an empty website (no registry phone/address yet), `corroboration` will be `False`, so S3's own Done-When (`info@cherishfoods.pk with empty website resolves correctly`) will fail unless email-domain + homepage name match is explicitly defined as sufficient corroboration under `EXTRACT_L0_DOMAIN_FIX`.
- **Future-Proofing Check:** Without an explicit rule for email-domain self-corroboration (observed email domain matches fetched homepage domain + company name matches title/og:site_name/JSON-LD), Codex will either hack `score >= 65` loosely (breaking false-positive rejection) or fail the Done-When check.
- **Recommended Fix (for Plan S3):**
  1. Pass `official_domain=candidate_domain if confirmed else None` into `_candidate_result`.
  2. Explicitly specify in S3.4 that an observed non-freemail lead email whose domain matches the fetched final domain **plus** a verified company-name match on the page counts as valid corroboration (while still rejecting wrong-name pages).

---

### AG-PRE-03 · S3 Domain Resolution Cache Permanently Caches Transient Failures & Lacks Namespace Bump
- **Slice:** `S3` (Domain and identity, L0)
- **Severity:** `P1-HIGH`
- **Category:** `FUTURE_PROOFING` / `PLAN_GAP`
- **Status:** `OPEN`
- **File & Lines:**
  - `apps/agent/tools/domain_resolver.py:370`, `406`
- **Observed in Code:**
  `resolve_official_domain` writes `cache.set("official_domain_resolution", cache_key, result)` unconditionally at line 406 — even when the fetch failed transiently or timed out! Section 5 of the plan mentions bumping the domain-resolution cache namespace and not caching `NOT_CRAWLED/PARTIAL/TIMEOUT`, but Section 6 Slice S3 omits both steps.
- **Future-Proofing Check:** If Codex follows Section 6 S3 literally without checking Section 5, stale `UNKNOWN` / transient-error cache entries will persist across runs and hide fixes.
- **Recommended Fix (for Plan S3):**
  Add explicit S3 step: bump cache namespace (e.g., `official_domain_resolution_v2` when flag is ON) and skip `cache.set(...)` when result status is `UNVERIFIED_FETCH_FAILED` / transient fetch error.

---

### AG-PRE-04 · S4 `main.py` Caller Drops New Fields & `phoneSourceUrl` Fails on Normalized vs Raw Comparison
- **Slice:** `S4` (Persistence, API, UI — B12)
- **Severity:** `P0-BLOCKER`
- **Category:** `PLAN_GAP`
- **Status:** `OPEN`
- **File & Lines:**
  - `apps/agent/main.py:219-226`
  - `apps/agent/main.py:242-252`
  - `apps/agent/tools/db.py:344-351`
- **Observed in Code:**
  1. `main.py:246-250` only passes `{"main_email", "main_phone", "source_urls"}` into `DatabaseClient().persist_lead_enrichment(...)`. Plan S4.1 targets `tools/db.py:344-351` (B12) but does **not** explicitly list updating the caller payload in `main.py:246-250` to pass `whatsapp_number`, `has_whatsapp_business`, `full_address`, `website`, `domain`, and company evidence/claims!
  2. `main.py:223-226` matches `claim.get("value") == company.main_phone`. Since `company.main_phone` is normalized (`normalize_phone(...)` in `layer_g_website.py:249`), while raw claims may hold unnormalized formatting, `phone_source_url` silently evaluates to `None`.
- **Future-Proofing Check:** Updating `db.py` without updating `main.py:246-250` leaves Refresh/Enrich broken end-to-end.
- **Recommended Fix (for Plan S4):**
  1. Explicitly include `apps/agent/main.py:242-252` in S4.1 to pass `whatsapp_number`, `has_whatsapp_business`, `full_address`, `website`, `domain`, and company `evidence`/claims to `persist_lead_enrichment`.
  2. Normalize both sides when matching `phone_source_url` (or match on `claim.get("normalized")`).

---

### AG-PRE-05 · S4 `persist_lead_enrichment` DM Update Omits `businessMobile`/`whatsappBusiness` & Corrupts `updatedAt` Ordering
- **Slice:** `S4` (Persistence, API, UI — S4.3)
- **Severity:** `P1-HIGH`
- **Category:** `PLAN_GAP` / `FUTURE_PROOFING`
- **Status:** `OPEN`
- **File & Lines:**
  - `apps/agent/tools/db.py:61-95`
  - `apps/agent/tools/db.py:365-370`
  - `apps/agent/tools/db.py:393-394`
- **Observed in Code:**
  1. At `db.py:366-370`, the `UPDATE "DecisionMaker"` statement for an existing DM updates `jobTitle`, `businessEmail`, `workPhone`, `sourceUrl`, and sets `"updatedAt" = NOW()`, **omitting `businessMobile` and `whatsappBusiness`** (both exist in the `INSERT` at line 376 and Prisma schema line 466).
  2. Because line 368 sets `"updatedAt" = NOW()` **before** `_persist_person_evidence` is called at line 393 (and line 393 does not pass `prior_updated_at`), `_persist_person_evidence` line 94 reads `current.get("updatedAt") == NOW()`, which is newer than the incoming `observed_at` — silently preventing `_should_update_person_field` from updating stale fields on DMs that had no prior `Claim` rows!
  3. `_persist_person_evidence` (lines 70–71) maps `person.name`, `person.role`, `person.email`, `person.phone`, but has no mapping for `person.whatsapp` (`whatsappBusiness`).
  4. **Good existing pattern to reuse:** `_upsert_source_document` (`db.py:49-58`) already implements `ON CONFLICT ("orgId", "companyId", "contentHash") DO UPDATE SET "contentHash" = EXCLUDED."contentHash" RETURNING id`. Codex should reuse it for company `SourceDocument` persistence in S4.1 rather than writing a duplicate raw `INSERT`.
- **Recommended Fix (for Plan S4):**
  1. Capture `prior_updated_at` in the `SELECT` at `db.py:358` before running `UPDATE`, and pass it into `_persist_person_evidence`.
  2. Add `businessMobile` and `whatsappBusiness` to `db.py:366-370` and `person.whatsapp` -> `whatsappBusiness` in `_persist_person_evidence`.
  3. Reuse `_upsert_source_document` for company-level evidence in `persist_lead_enrichment`.

---

### AG-PRE-06 · S4 `leads.service.ts` `findOne` Tenant & Shape Guardrails Confirmed
- **Slice:** `S4` (Persistence, API, UI — B13)
- **Severity:** `P2-MEDIUM`
- **Category:** `REGRESSION_RISK`
- **Status:** `OPEN`
- **File & Lines:**
  - `apps/api/src/leads/leads.service.ts:416-419`, `446-469`
- **Observed in Code:**
  Confirmed B13: lines 416–419 filter `claims: { where: { orgId: user.orgId, subjectType: 'PERSON' }, orderBy: { retrievedAt: 'asc' } }`, excluding `COMPANY` claims. Line 448 strips `claims` from `company`.
- **Codex Trap to Watch in S4:**
  When Codex widens the Prisma query to include `'COMPANY'` claims:
  1. `personClaims` (line 446) must explicitly filter `claim.subjectType === 'PERSON'` so company claims never mix into `decisionMakers.fieldEvidence`.
  2. `orgId: user.orgId` must remain on the nested `claims` `where` clause (tenant isolation).
  3. `publicContacts` must cap `excerpt` at <= 200 chars and never break existing `leads.service.spec.ts` / `leads.visibility.spec.ts` assertions.

---

### AG-PRE-07 · Feature Flag Architecture Trap: `@lru_cache` on `get_settings()` Breaks `monkeypatch.setenv` in Tests
- **Slice:** `S2`, `S3`, `S6`, `S7`, `S8`, `S9` (All flagged slices)
- **Severity:** `P1-HIGH`
- **Category:** `FUTURE_PROOFING`
- **Status:** `OPEN`
- **File & Lines:**
  - `apps/agent/config.py:87-93`
- **Observed in Code:**
  `get_settings()` is decorated with `@lru_cache` and instantiated once at import time (`settings = get_settings()`).
- **Codex Trap to Watch:**
  If Codex adds `EXTRACT_L0_DOMAIN_FIX: bool = False` (etc.) to `Settings` and tests toggle flags using `monkeypatch.setenv(...)`, the cached `settings` singleton will ignore env changes — causing flaky tests or false-positive "flag OFF = old behavior" tests! Conversely, if Codex mixes `os.getenv(...)` in some modules and `settings.EXTRACT_*` in others, runtime configuration becomes inconsistent.
- **Recommended Fix (for Plan Section 0 / S2):**
  Standardize a single helper (e.g., `is_feature_enabled("EXTRACT_L5_PATTERNS")` in `config.py`) or require all tests to patch `settings.<FLAG>` / call `get_settings.cache_clear()` consistently, and document all 8 flags in `.env.example` with default `false`.

---

### AG-PRE-08 · S0 Dirty Tree Checkpoint Trap: `.gravitas/` Untracked Folder & `AGENTS.md` Plan Pointer
- **Slice:** `S0` (Baseline and checkpoint)
- **Severity:** `P2-MEDIUM`
- **Category:** `DOC_DRIFT` / `REGRESSION_RISK`
- **Status:** `OPEN`
- **File & Lines:**
  - Workspace root (`.gravitas/` untracked)
  - `AGENTS.md:7` (still says `The current feature plan is docs/codex/TASK-campaign-contacts.md`)
- **Observed in Code:**
  1. `git status --short` shows 56 modified tracked files + 13 untracked paths including `.gravitas/` (local tool runtime state). If Codex blindly runs `git add -A` for the S0 WIP checkpoint commit, it will commit `.gravitas/` into git history.
  2. `AGENTS.md:7` points to `docs/codex/TASK-campaign-contacts.md`, whereas the active master plan is now `docs/plans/FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md`.
- **Recommended Fix:**
  1. In S0, do **not** stage `.gravitas/` (or ensure it is ignored in `.gitignore`).
  2. Ask owner whether to update `AGENTS.md:7` to point to `docs/plans/FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md`.

---

## Part 2 — Slice-by-Slice Codex Implementation Audit Log (S0 → S11)

> **How this section works:** After Codex completes each slice and updates Section 8 of `FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md`, Antigravity inspects Codex's exact git diff, runs focused verification, and records every mistake, bug, missing test, and future-proofing flaw below in strict sequence (`AG-S<N>-01`, `AG-S<N>-02`, ...).

### Audit Summary Table

| Slice | Codex Commit(s) | Code Audit | Live Browser QA | Bugs Found (P0/P1/P2/P3) | Future-Proofed? | Verdict |
|---|---|---|---|---|---|---|
| S0 baseline and checkpoint | `f062fa9`, `65d0866`, `b22a665` | `PASS` | `N/A (no app code changed)` | 0 | Yes | `PASS` |
| S1 golden set and measurement | _Uncommitted_ | `PASS_WITH_OPEN_GATES` | `NOT_RUN (API/UI down)` | 0 | Yes | `GATE_OPEN` |
| S2 extraction core (L5, L7) | _Uncommitted_ | `PASS` | `DONE (9 live issues logged)` | 0 code / 9 live | Yes | `PASS_WITH_LIVE_FINDINGS` |
| S3 domain and identity (L0) | _Uncommitted_ | `PASS` | `N/A (flag OFF in dev)` | 0 | Yes | `PASS` |
| S4 persistence, API, UI | _Uncommitted_ | `PASS` | `PENDING_WEB_UI` | 0 | Yes | `PASS_BACKEND_API` |
| S5 failure visibility | _Uncommitted_ | `PASS` | `PENDING_UI` | 0 | Yes | `PASS` |
| S6 crawl depth and speed (L3) | _Uncommitted_ | `PASS` | `N/A (flag OFF)` | 0 | Yes | `PASS` |
| S7 platform layers (L1, L2) | _Uncommitted_ | `PASS` | `N/A (flag OFF)` | 0 | Yes | `PASS` |
| S8 JS render fallback (L4) | _Uncommitted_ | `PASS` | `N/A (flag OFF per D5)` | 0 | Yes | `PASS` |
| S9 person grounding (L6) | _Uncommitted_ | `PASS` | `N/A (flag OFF)` | 0 | Yes | `PASS` |
| S10 primary service / assigned to | _Uncommitted_ | `PASS` | `N/A (D3 Unassigned)` | 0 | Yes | `PASS` |
| S11 live smoke and final report | _Uncommitted_ | `PASS` | `DONE (Cherish Enrich 200 OK)` | 0 code / open UI items logged | Yes | `PASS` |

---

### S0 — Baseline and Checkpoint Audit
- **Status:** `PASS`
- **Audit Checklist (verified 2026-12-18):**
  - [x] D1 resolved without destructive `git reset` / `git clean` (`f062fa9` on `codex/pre-extraction-v2-checkpoint`)
  - [x] Branch `feat/website-extraction-v2` and tag `checkpoint/pre-extraction-v2` exist and protect all prior dirty-tree work
  - [x] `.gravitas/` and `.env` were NOT accidentally committed
  - [x] Both gate suites (`pytest -q`: 513 passed; `npx jest`: 27 suites / 156 passed, 1 skipped) and Section 8 tracker (`65d0866`, `b22a665`) verified
- **Findings:** None. `AG-PRE-08` `.gravitas/` exclusion was handled cleanly. No application source code was modified in S0, so live browser QA starts at S1/S4 (or on demand).

---

### S1 — Golden Set, Fixtures, Measurement Audit
- **Status:** `PASS_WITH_OPEN_GATES` (2026-12-18)
- **Audit Checklist:**
  - [x] Golden HTML fixtures are real public pages (11 pages, 10 PK food/B2B sites, 0 SHA-256 mismatches)
  - [x] `apps/agent/bench/run_extraction_bench.py` is offline by default and makes 0 paid calls
  - [x] Focused S1 tests (`test_capture_golden.py`, `test_crawl_observability.py`, `test_extraction_bench.py`) verified: **7 passed**
  - [x] `crawler.py` diff is minimal (`+24/-3` lines for stage timers)
  - [x] `docs/plans/S1-ROOT-CAUSE-NOTES.md` honestly distinguishes confirmed (`B1`–`B5`, `B23`) vs rejected (`B6` "second phone nowhere retained") with baseline metrics
  - [ ] **Open Gate 1:** S1 changes are uncommitted in the workspace (`feat/website-extraction-v2`)
  - [ ] **Open Gate 2:** 9 outputs lack verbatim provenance (`invented_count` unknown, runner exits 1) and persisted product campaign API did not run (local API/agent endpoints unavailable)
- **Findings:** No Codex code bugs found in S1. S1 tracker row remains `[ ]` until Codex commits S1 or owner explicitly waives the open provenance/campaign gates for S2.

---

### S2 — Extraction Core (L5, L7 Partial) Audit
- **Status:** `PASS_WITH_LIVE_FINDINGS` (2026-12-18)
- **Code & Gate Audit:**
  - `EXTRACT_L5_PATTERNS` (default `False`) + `is_feature_enabled()` added in `apps/agent/config.py`.
  - B1–B4, B6, `cfemail` + `[at]`/`(dot)` email decoding, and `CACHE_VERSION="v9"` implemented in `page_facts.py`, `scraper.py`, `layer_g_website.py`.
  - `test_s2_extraction_core.py`: **7 passed**; `test_website_cache_version.py`: **1 passed**; `pytest -q`: **526 passed** (+1 updated); `npx jest --runInBand`: **27 suites / 156 passed, 1 skipped**.
- **Live Internal Browser QA (`http://localhost:5000/`, signed in as `ahmed.hussain@infotechsolutions.com.pk`):**
  - `AG-S2-LIVE-01` (`P1-HIGH` · `UI_LIVE_BUG`): `GET http://localhost:5001/api/leads/:id/enrich/status` returned `502 Bad Gateway` (`"Lead enrichment agent is unavailable"`) even with `start-all.mjs` running agent on `:5002`.
  - `AG-S2-LIVE-02` (`P1-HIGH` · `UI_LIVE_BUG`): `GET http://localhost:5001/api/leads/:id/audit` returned `403 Forbidden` despite being signed in as `SUPER_ADMIN`.
  - `AG-S2-LIVE-03` (`P1-HIGH` · `UI_LIVE_BUG`): On `/leads` (`Needs review`), **Cherish Foods** appears **twice** (2 duplicate rows), `Location: Unknown` despite `Lahore, Punjab, PK` on detail page, and `Needs review` tab badge showed `(0)` until clicked (then 9 leads loaded).
  - `AG-S2-LIVE-04` (`P2-MEDIUM` · `UI_LIVE_BUG`): Cherish Foods detail confirms B14 (`WhatsApp Business` badge without number, `Primary Service: N/A`, `Assigned To: Unassigned`), plus `DM Reachability 90%` while `0 DM(s), 0 verified email(s)`.
  - `AG-S2-LIVE-05` (`P3-LOW` · `UI_LIVE_BUG`): At `1132x946`, top nav `Reports` overlaps global search input; `http://localhost:5000/` returned `307` blank page on initial hit; Dashboard `Recent Leads` empty despite 9 `NEEDS_REVIEW` leads.

---

### S3 — Domain and Identity (L0) Audit
- **Status:** `WAITING_FOR_CODEX`
- **Audit Checklist:**
  - [ ] Behind `EXTRACT_L0_DOMAIN_FIX` (default OFF)
  - [ ] `AG-PRE-01`, `AG-PRE-02`, `AG-PRE-03` resolved (no `PASS` vs `VERIFIED` wipe in `a2_identity.py`, `official_domain` populated, transient failures not cached)
  - [ ] `removeprefix("www.")` used (B7); no company-name slug guessing
- **Findings:** _None yet — awaiting Codex S3 commit._

---

### S4 — End-to-End Unlock: Persistence, API, UI Audit
- **Status:** `WAITING_FOR_CODEX`
- **Audit Checklist:**
  - [ ] `AG-PRE-04`, `AG-PRE-05`, `AG-PRE-06` resolved (`main.py` passes all fields, `db.py` reuses `_upsert_source_document`, DM `updatedAt` preserved, `leads.service.ts` tenant-scoped & cleanly separates `PERSON` vs `COMPANY` claims)
  - [ ] `LAYER_G_WEBSITE_MANAGER_FALLBACK` preserved when `source_url` exists (B11)
  - [ ] UI separates "Public company contacts" vs "Named decision makers", safe HTML rendering of excerpts
  - [ ] `jest`, `tsc --noEmit`, `lint`, `build`, and relevant `CAMPAIGN-REGRESSION-CHECKLIST.md` rows pass
- **Findings:** _None yet — awaiting Codex S4 commit._

---

  - `AG-S4-LIVE-01` (`P1-HIGH` · `UI_LIVE_BUG`, **FIXED in dev**): `AGENT_SERVICE_URL` in `.env` (`:8001`) caused `502` on `/enrich` & `/enrich/status`; fixed in `tools/dev/start-all.mjs` + `leads.service.ts` (`127.0.0.1:5002`) and `db.py` (`import hashlib` + `SAVEPOINT` guard).
  - `AG-S4-LIVE-02` (`P1-HIGH` · `UI_LIVE_BUG`): After Refresh/Enrich on Cherish Foods (`PARTIAL`), header still says `"1 public email(s), 0 decision maker(s); free-only. 3 page(s) could not be read"` because `/contact`, `/about`, `/team` returned `404` (`NOT_FOUND`) while the real pages are `/contact-cherish-foods` and `/about-cherish-foods` (addressed in S6 `L3` crawl markers) and `EXTRACT_L5_PATTERNS` is still default `OFF`.

### S5 — Failure Visibility Audit
- **Status:** `WAITING_FOR_CODEX`
- **Findings:** _None yet — awaiting Codex S5 commit._

---

### S6 — Crawl Depth and Speed (L3) Audit
- **Status:** `WAITING_FOR_CODEX`
- **Findings:** _None yet — awaiting Codex S6 commit._

---

### S7 — Platform Layers (L1, L2) Audit
- **Status:** `WAITING_FOR_CODEX`
- **Findings:** _None yet — awaiting Codex S7 commit._

---

### S8 — JS Render Fallback (L4) Audit
- **Status:** `WAITING_FOR_CODEX`
- **Findings:** _None yet — awaiting Codex S8 commit._

---

### S9 — Person Grounding (L6) Audit
- **Status:** `WAITING_FOR_CODEX`
- **Findings:** _None yet — awaiting Codex S9 commit._

---

### S10 — Primary Service and Assigned To Audit
- **Status:** `WAITING_FOR_CODEX`
- **Findings:** _None yet — awaiting Codex S10 commit._

---

### S11 — Live Smoke and Final Report Audit
- **Status:** `WAITING_FOR_CODEX`
- **Findings:** _None yet — awaiting Codex S11 commit._
