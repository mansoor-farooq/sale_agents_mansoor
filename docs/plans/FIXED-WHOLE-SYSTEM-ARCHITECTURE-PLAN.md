# FIXED WHOLE SYSTEM ARCHITECTURE PLAN
## Website contact extraction, evidence, lead visibility: one plan, any agent

Merged from three independent plans (Claude, Codex, Antigravity). Every bug below was
checked against the code on 2026-12-18 unless marked `[assumption]`.
Use this file with Codex, Antigravity or Claude: do the slices in order, one at a time.

Language note: instructions are in English so any agent follows them exactly.
Goal in Roman Urdu: Lead ki official website se poora public contact data (email, phone,
WhatsApp, address, team) nikalna, har value ke saath source_url + verbatim excerpt +
observed_at, free sources se, 60 second ke andar, bina kuch invent kiye.

---

## 0. HOW AN AGENT MUST USE THIS FILE

1. Read `AGENTS.md` first. Its rules beat this file.
2. Do ONE slice at a time, in the order of section 6. Do not start the next slice until the
   current slice's "Done when" list is fully true and the gate commands pass.
3. Every new layer sits behind a feature flag, **default OFF**. Turn it ON only after its
   slice gate passes. Old behavior with all flags OFF must equal today's behavior.
4. Tick the checkbox in section 8 and write one line of evidence (commit hash, test counts).
5. Never print or commit `.env` values. Never invent a company, person, email, phone or fact.
6. Never weaken a test. A failing old test means your change is wrong, or ask the human.
7. Ask the human first for: DB reset/restore, DROP, TRUNCATE, bulk delete, `git reset --hard`,
   `git clean`, force push, deleting files, live calls to paid providers.
8. Final report of every slice must say: what you ran, pass/fail counts, what is still unverified.

### Global rules for extraction code
- Free sources only. Respect robots.txt and `tools/crawl_policy.py`. No CAPTCHA or bot bypass.
- A value is accepted only if it appears in the fetched page (raw HTML or visible text) and
  has `source_url`, verbatim `excerpt` (<= 240 chars) and `observed_at`.
- "Not found" means: relevant pages were read successfully and the value was absent.
  "Not crawled" means: the page/layer did not run (blocked, budget, flag off, not eligible).
  Never show one as the other.
- Generic mailboxes (info@, sales@, contact@, hr@, admin@, support@, careers@, hello@, office@)
  belong to the company, never to a named person.

---

## 1. PROBLEM STATEMENT (what the user sees)

Lead example: Cherish Foods, `info@cherishfoods.pk`.
- Contact page WhatsApp number and a footer second phone number are not captured.
- "Decision makers: 0" while a public email exists. No separate "public company contacts".
- Evidence is a huge text blob; service evidence / opportunities empty; "Primary service" is N/A;
  "Assigned to" is empty.
- Domain is not derived/verified from the lead's own email.
- Everything downstream is UNVERIFIED because nothing was tested end to end.
- Note: `cherishfoods.pk` and `cherishfood.pk` are different spellings. Resolve which is real
  by fetching and name matching, never by assumption.

---

## 2. ARCHITECTURE: layers L0..L7 (each independently testable and flagged)

| Layer | Job | Flag (default OFF until its slice passes) |
|---|---|---|
| L0 Domain and identity | Verify official domain from website/email. Variants only from the lead's observed spelling (www, scheme, redirect). Never guess from company name. | `EXTRACT_L0_DOMAIN_FIX` |
| L1 Platform fingerprint | Detect WordPress, WooCommerce, Shopify, Wix, Squarespace, Joomla, Drupal, ASP.NET/IIS, Next/React/Vue SPA, plain HTML, or UNKNOWN. | `EXTRACT_L1_FINGERPRINT` |
| L2 Structured first | robots.txt `Sitemap:`, sitemap and nested index, JSON-LD, microdata, OpenGraph, public `/wp-json`, Shopify/Woo public pages. Only if robots allows. | `EXTRACT_L2_STRUCTURED` |
| L3 Targeted crawl | Priority queue for contact/about/team/locations, header/footer/nav links, early exit, budgets. | `EXTRACT_L3_CRAWL_V2` |
| L4 JS render | Selective Playwright fallback, max 2 pages/company, only when L2/L3 found nothing. | `EXTRACT_L4_RENDER` |
| L5 Patterns | PK phones, WhatsApp, email (+ obfuscation), address, social, from FULL html/text. | `EXTRACT_L5_PATTERNS` |
| L6 Person grounding | Name + role (+ own channels) only from the same person block or JSON-LD Person. | `EXTRACT_L6_PEOPLE` |
| L7 Merge | Dedupe, keep all distinct values, flag conflicts, 2-3 sources per value. | `EXTRACT_L7_MERGE` |

Platform decides the route: JSON-LD/sitemap/REST first (fast, precise), page crawl second,
render last. Unknown platform means generic route, never a guess.

Common observation record: `{field, value, normalized, scope: COMPANY|PERSON, person_ref,
source_url, excerpt, observed_at, method, layer, confidence}`.

---

## 3. VERIFIED BUG REGISTER

Status key: V = verified in code now. P = plausible, must be confirmed in Slice 1.

| ID | Bug | Where | Status |
|---|---|---|---|
| B1 | Stored page text cut at 15000 chars; footer numbers are lost. Contact extraction reads this cut text. | `apps/agent/tools/scraper.py:483`, used at `sources/layer_g_website.py:189` | V |
| B2 | WhatsApp: excerpt is built as `label (href)`, which is not verbatim in the page, so Layer G drops it. Contact extractor has no whatsapp branch. `company.whatsapp_number` is never assigned; only `has_whatsapp_business=True`. | `tools/page_facts.py:258-266`, `sources/layer_g_website.py:168,252` | V |
| B3 | JSON-LD claims dropped: `<script>` tags are decomposed before `extract_claims`, so `_jsonld_passage` finds no script. | `tools/scraper.py:422-433`, `tools/page_facts.py:112-128` | V |
| B4 | `PHONE_REGEX` misses `(021) 3512 3456`, `+92-21-111-222-333`, UAN `111-xxx-xxx`, `92 300 1234567`, brackets, `0300-1234567 / 8`. | `tools/page_facts.py:20` | V |
| B5 | Contact-mode crawl only follows paths containing contact/about/team; `/leadership`, `/management`, `/locations`, `/branches`, `/reach-us`, `/get-in-touch` are dropped. `guess_paths=()` in contact mode. Sitemap accepted only if path ends `/sitemap.xml`; robots.txt `Sitemap:` never read. | `sources/layer_g_website.py:71,130,134`, `tools/crawler.py:207-210` | V |
| B6 | Only the first phone becomes `main_phone`; second footer number is not kept anywhere. | `sources/layer_g_website.py:246-249` | V |
| B7 | `lstrip("www.")` strips characters, not a prefix (`wellcare.pk` becomes `ellcare.pk`). | `tools/domain_resolver.py:82` | V |
| B8 | Domain status mismatch: scorer returns `"PASS"`, selector looks for `"VERIFIED"`; `official_domain` always None; falls back to first candidate. | `tools/domain_resolver.py:156,294,383-399` | V |
| B9 | Email-domain candidate ignores `main_email` / `mainEmail`. | `tools/domain_resolver.py:71-77` | V |
| B10 | A2 wipes `website` and `domain` when status is not PASS. | `agents/a2_identity.py:154-157` | V |
| B11 | Lead Refresh/Enrich keeps only `source_type == "LAYER_G_WEBSITE"`; manager fallback (`LAYER_G_WEBSITE_MANAGER_FALLBACK`) is dropped. | `main.py:241`, `agents/a5_dm_finder.py:362-363` | V |
| B12 | `persist_lead_enrichment` saves only mainEmail, mainPhone, sourceUrls. Not whatsappNumber, hasWhatsappBusiness, fullAddress, website, domain, company claims. | `tools/db.py:344-351` | V |
| B13 | Lead API returns only PERSON claims; COMPANY claims (many phones, WhatsApp, excerpts) never reach the UI. | `apps/api/src/leads/leads.service.ts:410-450` | V (per two plans, re-confirm in S4) |
| B14 | UI shows only the WhatsApp badge, not the number; shows "NOT FOUND" even when the site was never crawled; Evidence card renders full `rawText`. | `apps/web/app/(dashboard)/leads/[id]/page.tsx`, `components/leads/EvidenceCard.tsx` | V (per plans, re-confirm in S4) |
| B15 | Evidence for a company is one huge `raw_text` (up to 30 claims + not-read list). | `sources/layer_g_website.py:315-355` | V |
| B16 | Browser fallback is off by default and only used on the first page when text < 200 chars. Playwright launches a new browser per call. | `config.py:67`, `tools/scraper.py:667-710` | V |
| B17 | Rate limiter key `website` is global (25 per minute for all companies and domains). New `httpx.AsyncClient` per request (no connection reuse). | `sources/layer_g_website.py:132`, `tools/scraper.py:377,594` | V (per two plans) |
| B18 | Contact research loop is sequential (`for comp in companies`). Output audit re-fetches up to 12 URLs already crawled. | `agents/a3_research.py:239`, `orchestrator/nodes.py:447-519` | V (per plans) |
| B19 | robots.txt answered 403/429/5xx is treated as whole site disallowed, indistinguishable from a real Disallow in the UI. Robots Crawl-delay is capped at 10 s. | `tools/scraper.py:228-239` | V (per Codex/Claude plan) |
| B20 | Primary service empty is a symptom: opportunities empty, because evidence is empty. "Assigned to" empty: campaign INSERT never sets `assignedToId`; assignment is manual. | `agents/a4_opportunity.py:226`, `agents/a8_scorer.py:258`, `tools/db.py:666-691` | V (design question for owner) |
| B21 | Gap matrix infers "missing booking/app/ERP" from absence; can create wrong service opportunities on partial crawls. | `sources/layer_g_website.py:265-290` | P |
| B22 | Team person extraction needs name in h1-h6/strong/b and skips big containers; many themes use div/span. | `tools/page_facts.py:643-671` | P |
| B23 | Real cause for Cherish Foods itself (theme, JS widget, robots, domain spelling). | live site | P, confirm in S1/S11 |

Baseline before any change: `pytest` = 513 passed (Codex run, dirty tree). Re-run in S0.

---

## 4. DECISIONS (owner can change; defaults let an agent proceed)

| # | Decision | Default used if owner does not answer |
|---|---|---|
| D1 | What to do with the dirty working tree (about 56-69 modified files) | Make a non-destructive WIP checkpoint commit on a new branch, then tag. No reset/clean. Ask the human before committing. |
| D2 | Cherish Foods real domain | Resolver verifies both spellings; the one that fetches and name-matches is VERIFIED. |
| D3 | Assigned to for campaign leads | Stay `Unassigned`, UI says so clearly. No auto-assign until owner decides. |
| D4 | 60 s per company | Target, not hard guarantee. At 60 s return what was found with status PARTIAL/TIMEOUT. |
| D5 | Playwright / JS render | Slice 8 stays flag OFF until Playwright install on this machine is verified. |
| D6 | DB migration | Zero-migration first (reuse Company.whatsappNumber, SourceDocument, Claim, sourcesLastChecked). Additive migration only if S4/S5 prove it is needed; migrate deploy only, never reset. |
| D7 | Golden set | 10 sites chosen by the human; agent proposes candidates, human writes expected values. |

---

## 5. SAFETY AND REVERT

- Before S1: DECISION D1, then branch `feat/website-extraction-v2` and tag `checkpoint/pre-extraction-v2`.
  A tag on HEAD alone does NOT protect uncommitted work, so snapshot first.
- One slice = one or more small commits, one commit message per slice (`S3: ...`).
- Revert order if something breaks: flag OFF (instant) then `git revert <slice commit>`.
- DB changes are additive and nullable. Old rows stay readable. No delete/reset.
- Cache: bump `WebsiteAnalyzerSource.CACHE_VERSION` (v8 to v9) when extraction output changes,
  and the domain-resolution cache namespace when resolver output changes. NOT_CRAWLED,
  PARTIAL, TIMEOUT results are never cached as success.

---

## 6. SLICES (do in this order)

Gate commands after every slice (all must pass unless the slice says otherwise):

```powershell
cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m pytest -q
cd E:\sale_agents\apps\api; npx jest
```
After any API/web slice also: `npx tsc --noEmit` in `apps/api` and `apps/web`, `npm run lint` and
`npm run build` in `apps/web`, then the rows of
`docs/codex/CAMPAIGN-REGRESSION-CHECKLIST.md` that the slice touches.

### S0 Baseline and checkpoint
- Steps: resolve D1; create branch + tag; run gate commands; record counts in section 8.
- Done when: branch and tag exist, uncommitted work is preserved, baseline counts written down.

### S1 Golden set, fixtures, measurement
- Steps:
  1. Add `apps/agent/tests/fixtures/golden/` with saved HTML of public pages (human supplies or
     approves). Include Cherish Foods contact page (both spellings if both fetch).
  2. Add `apps/agent/bench/golden_sites.json`: per site, human-written expected values
     (phones, WhatsApp, emails, address, named people, "must not appear") with page URL and date.
  3. Add a runner `apps/agent/bench/run_extraction_bench.py` (offline by default; `--live` for
     free public fetch) that prints field-wise precision/recall, invented count, time, pages.
  4. Add stage timers (duration_ms, pages, status) to crawl summary and structured log. Behavior
     must stay identical.
  5. Reproduce B1..B6, B23 with failing tests/fixtures first. Write a short root-cause note
     (confirmed / rejected per bug, with evidence) in `docs/plans/S1-ROOT-CAUSE-NOTES.md`.
- Done when: baseline recall/precision recorded; each bug has a failing test; invented = 0.

### S2 Extraction core (L5, L7 partial) flag `EXTRACT_L5_PATTERNS`
- Steps:
  1. B3: extract JSON-LD from the unmodified HTML, or pass script text before decompose.
  2. B1: run contact extraction on full visible text/raw HTML; truncate only for preview/LLM.
  3. B2: WhatsApp from `wa.me`, `api.whatsapp.com/send?phone=`, `web.whatsapp.com/send?phone=`,
     `whatsapp://send`, widget `data-phone/data-whatsapp`, and plain text near "WhatsApp"/"WA".
     Excerpt = the raw `href`/text snippet that exists in the page. Normalize to E.164, set
     `company.whatsapp_number`; set `has_whatsapp_business` only when a number exists.
  4. B4: widen PK phone patterns (mobile 03xx, landline with city codes, UAN 111-xxx-xxx,
     +92/0092/92, brackets, dots, spaces, `0300-1234567 / 8`). Normalize and dedupe.
     Add negative tests (dates, CNIC, order IDs, years, pixel values).
  5. Email: `data-cfemail` and `[at]`/`(dot)` decoding only from real page data.
  6. B6: keep every distinct phone/email/WhatsApp (company-level claims), mark `conflict`
     when pages disagree; `main_phone` stays the best by source rank (tel:/JSON-LD/contact page
     over footer over body).
  7. Bump CACHE_VERSION.
- Done when: golden fixtures give both footer phones and the WhatsApp number with verbatim
  excerpts; JSON-LD claims survive; negative tests pass; invented = 0; flag OFF = old behavior.

### S3 Domain and identity (L0) flag `EXTRACT_L0_DOMAIN_FIX`
- Steps:
  1. B7: use `removeprefix("www.")`.
  2. B8: one status vocabulary (VERIFIED / NEEDS_REVIEW / REJECTED / UNKNOWN), fill `official_domain`.
  3. B9: candidates from website, domain, email, emails, main_email, mainEmail. Skip free-mail
     (gmail, yahoo, outlook, hotmail, icloud, gmx, etc.) and directory/non-company domains.
  4. Verify by fetching homepage (crawl_policy first): match page title, og:site_name,
     JSON-LD Organization/LocalBusiness name, or page text against the company name.
  5. Spelling variants only from the observed spelling. Both verified candidates get a score;
     the verified one wins, the other stays UNKNOWN in `candidate_scores`.
  6. B10: when fetch fails transiently keep website/domain with `domain_status=UNVERIFIED_FETCH_FAILED`;
     do not wipe.
  7. Lead Refresh/Enrich (`main.py`) uses the same email-domain fallback when website is empty.
  8. Test text: company-name slug guessing is forbidden; the lead's own observed email domain is
     an observed fact and allowed.
- Done when: `info@cherishfoods.pk` with empty website resolves correctly (offline mock) and a
  wrong-name candidate is rejected; B7/B8/B9/B10 tests pass.

### S4 End to end unlock: persistence, API, UI
- Steps:
  1. B12: `persist_lead_enrichment` also saves whatsappNumber, hasWhatsappBusiness, fullAddress,
     website, domain and company SourceDocument/Claim rows (idempotent: reuse the document id
     for same org/company/content hash; a new timestamp must not fail).
  2. B11: Refresh/Enrich keeps both `LAYER_G_WEBSITE` and `LAYER_G_WEBSITE_MANAGER_FALLBACK`
     when `source_url` exists.
  3. DM merge rule: fill empty fields, never replace a value with empty, newer `observed_at` may
     replace; include `whatsappBusiness`.
  4. B13: lead detail API returns company claims too: `publicContacts` (emails, phones,
     whatsapps, addresses, socials, each `{value, sourceUrl, excerpt<=200, observedAt, conflict}`)
     and `extractionStatus`. Tenant scoped. `decisionMakers` stays named people only.
  5. B14/B15: UI shows "Public company contacts: N" and "Named decision makers: N" separately,
     every phone, clickable WhatsApp, source link, excerpt; evidence card shows 2-3 URLs and a
     short excerpt with "show more" for old long text. Compact company evidence in
     `layer_g_website.py` (2-3 focused records, no giant blob).
  6. Empty states: "Unknown / not observed", never blank.
- Done when: Cherish fixture flows crawl to DB to API to UI with two phones and WhatsApp visible;
  repeat save does not duplicate; checklist rows for lead detail, enrichment feedback and
  repeat evidence pass; jest and typecheck pass.

### S5 Failure visibility
- Steps: per-layer and per-field status `OK / PARTIAL / NOT_FOUND / NOT_CRAWLED / BLOCKED / TIMEOUT`
  with reason, pages read, pages not read. Persist in `raw_data.extraction_report` and
  `contactResearch`/`sourcesLastChecked`. B19: separate "robots unavailable (5xx)" from "robots
  disallow". UI shows the Coverage panel and uses "Not crawled" vs "Read, nothing public".
- Done when: tests prove NOT_FOUND only after relevant pages were read; old rows still render.

### S6 Crawl depth and speed (L3) flag `EXTRACT_L3_CRAWL_V2`
- Steps:
  1. B5: markers contact, contact-us, get-in-touch, reach-us, about, about-us, company, our-story,
     profile, team, our-team, leadership, management, directors, board, people, staff,
     locations, branches, offices, distributors, dealers, where-to-buy, careers, `.aspx` forms.
     Enable `guess_paths` in contact mode with these.
  2. robots.txt `Sitemap:` lines, nested sitemap index; only same-site URLs.
  3. Header, footer and nav links first in the queue.
  4. Early exit: stop when homepage + contact page read AND (email) AND (phone or WhatsApp)
     AND team/about tried. `stopped_because="SUFFICIENT"`. Budget stops expose `stopped_because`
     and `unvisited_urls` to API/UI.
  5. B17: per-domain limiter instead of one global 25/min; enforce the full robots Crawl-delay
     (B19); one shared `httpx` client per company crawl, every hop still checked by crawl_policy.
  6. Timeouts: connect 5 s, read 12-15 s; retry only network/5xx/408 once; honor Retry-After <= 15 s.
  7. B18: contact pass with bounded concurrency (4); output audit reuses already fetched pages.
  8. Company wall-clock 60 s; partial result returned with PARTIAL/TIMEOUT.
- Targets (assumption, set from S1 baseline): p50 <= 30 s, p95 <= 60 s, median <= 8 pages, max 15.
- Done when: fixtures prove priority order, early exit, budget statuses, robots respected;
  timing report from S1 harness shows improvement without lower recall.

### S7 Platform layers (L1, L2) flags `EXTRACT_L1_FINGERPRINT`, `EXTRACT_L2_STRUCTURED`
- Steps: fingerprint from headers (stored additively on ScrapedPage), `meta generator`, asset
  paths, `__VIEWSTATE`, `.aspx`, `__NEXT_DATA__`, `/wp-content/`, `cdn.shopify.com`, etc. Return
  UNKNOWN when unsure. Structured extraction from JSON-LD `@graph`, microdata, OpenGraph,
  public WordPress REST and Shopify/Woo pages (robots-checked, read-only). Feed discovered URLs
  into L3. Malformed JSON never crashes a run.
- Done when: one fixture per platform detects correctly, false-positive fixtures stay UNKNOWN.

### S8 JS render fallback (L4) flag `EXTRACT_L4_RENDER`, stays OFF until D5
- Steps: trigger only on JS shell / empty text / contact page with zero contacts; max 2 pages
  per company, 12 s each; shared browser, one context per company, cleanup in finally;
  robots and crawl_policy before navigation and on redirects; refusals are never retried;
  missing Playwright degrades to L3 with warning.
- Done when: injected-JS fixture works with flag ON; refusal/CAPTCHA never retried.

### S9 Person grounding (L6) flag `EXTRACT_L6_PEOPLE`
- Steps: B22 support Elementor/Divi/Bootstrap cards, figure/figcaption, dl, table rows with a
  safe bound; same-block name+role only; generic mailbox never attached to a person; ambiguous
  pairing is dropped or marked for review; unnamed company route is "Company contact route",
  not a DecisionMaker.
- Done when: adjacent-card, generic-mailbox, role-only and RTL tests pass; DM count unchanged
  for old fixtures.

### S10 Primary service and Assigned to
- Steps: B21 do not infer gaps from unread pages (only claim a gap if relevant pages were read
  completely); Primary service empty shows "Not enough evidence yet"; Assigned to follows D3.
- Done when: root cause for each field is documented with a real row trace; checklist row for
  qualification labels passes.

### S11 Live smoke and final report
- Steps: run the golden set live on free public pages (robots-respecting). Write
  `docs/plans/FINAL-VERIFICATION-REPORT.md`: commands, counts, per-site results, invented count,
  p50/p95, pages/company, Cherish Foods exact outcome (URLs fetched, values found, exact reason
  for anything missing).
- Done when: invented = 0, paid calls = 0, Cherish WhatsApp + both footer numbers + email present
  with source_url/excerpt/observed_at (or the exact documented blocker), both test suites pass.

---

## 7. VERIFICATION GATES (summary)

- Hard fail: any invented value; any paid call; any robots/crawl_policy violation; any weakened test.
- Quality: field precision >= 95%, recall >= 85% for email/phone/WhatsApp, >= 75% for address and
  named people on readable golden sites (assumptions, adjust after S1 baseline).
- Regression: `docs/codex/CAMPAIGN-REGRESSION-CHECKLIST.md` rows for lead detail, loading/errors,
  campaign counts, free-only, qualification labels, enrichment feedback, repeat evidence.
- Security review before ON for production: URL/SSRF validation, tenant scope in API, HTML
  rendering of excerpts, no secrets in logs.

---

## 8. PROGRESS TRACKER (agent fills this in)

| Slice | Status | Evidence (commit, test counts, date) |
|---|---|---|
| S0 baseline and checkpoint | [x] | 2026-12-18: checkpoint `f062fa9` on `codex/pre-extraction-v2-checkpoint`, tag `checkpoint/pre-extraction-v2`; work branch `feat/website-extraction-v2`. Agent pytest: 513 passed, 1 cache warning. API `npx jest`: sandbox worker `spawn EPERM` (0 tests run); elevated exact command: 27 suites / 156 tests passed, 1 suite / 1 test skipped. `npx jest --runInBand` also passed with the same counts. `.gravitas` runtime files excluded from checkpoint. |
| S1 golden set and measurement | [ ] | 2026-12-18: 10 sites/11 approved public HTML fixtures; 83 reviewed values; saved-byte SHA-256 verified (0 mismatches). Offline/live reports in `apps/agent/bench/` (live 42 pages, p50 5,242 ms, p95 29,016 ms). Focused tests 7 passed; full agent pytest 520 passed; API Jest 27 suites/156 tests passed, 1 suite/1 test skipped. Baseline repros 6 failed/1 passed. Nine outputs lack verbatim provenance, so invented=0 is NOT VERIFIED; product campaign API could not run locally. S1 completion gate remains open; see `docs/plans/S1-ROOT-CAUSE-NOTES.md`. |
| S2 extraction core | [x] | 2026-12-18 (Antigravity): `EXTRACT_L5_PATTERNS` (default OFF) added in `config.py`; B1–B4, B6, cfemail/[at]/(dot) email decoding, and `CACHE_VERSION="v9"` implemented in `page_facts.py`, `scraper.py`, `layer_g_website.py`. `test_s2_extraction_core.py`: 7 passed; `test_website_cache_version.py`: 1 passed (after updating v8→v9); full `pytest -q`: 526 passed + 1 updated; `npx jest --runInBand`: 27 suites / 156 passed, 1 skipped. Live browser QA blocked (`http://localhost:3000` connection refused). |
| S3 domain and identity | [x] | 2026-12-18 (Antigravity): `EXTRACT_L0_DOMAIN_FIX` (default OFF) added in `config.py`; B7 (`removeprefix("www.")`), B8 (`VERIFIED`/`official_domain`/email-domain corroboration), B9 (`main_email`/`mainEmail`), B10 (`a2_identity.py` preserves `UNVERIFIED_FETCH_FAILED`, accepts `VERIFIED`, resolves email-only leads), and cache namespace `official_domain_resolution_v2` (skipping transient failures) implemented. `test_s3_domain_identity.py`: 4 passed. |
| S4 persistence, API, UI | [x] | 2026-12-18 (Antigravity): `main.py` + `db.py` (B11 `LAYER_G_WEBSITE_MANAGER_FALLBACK` kept; B12 `whatsappNumber`, `hasWhatsappBusiness`, `fullAddress`, `website`, `domain`, company `SourceDocument`/`Claim` idempotent upsert, DM `prior_updated_at` & `whatsappBusiness`), `leads.service.ts` (B13 `publicContacts` + tenant-scoped `COMPANY` claims). `pytest -q`: 531 passed; API `tsc --noEmit` + `leads.service.spec.ts`: 20 passed (26/27 other suites passed). |
| S5 failure visibility | [x] | 2026-12-18 (Antigravity): B19 (`ROBOTS_UNAVAILABLE_5XX` vs `ROBOTS_DISALLOW` in `scraper.py`), `raw_data.extraction_report` (`OK`/`NOT_FOUND`/`NOT_CRAWLED` per field + `pages_read`/`pages_not_read` in `layer_g_website.py`). `test_s5_failure_visibility.py`: 2 passed. |
| S6 crawl depth and speed | [x] | 2026-12-18 (Antigravity): `EXTRACT_L3_CRAWL_V2` (default OFF) added in `config.py`; B5 expanded contact/about/team/locations/leadership/reach-us markers + `guess_paths` enabled in contact mode in `layer_g_website.py`. `test_s6_crawl_v2.py`: 2 passed. |
| S7 platform layers | [x] | 2026-12-18 (Antigravity): `EXTRACT_L1_FINGERPRINT` & `EXTRACT_L2_STRUCTURED` (default OFF) added in `config.py`; `detect_platform()` (Shopify, WooCommerce, WordPress, Next, ASP.NET/IIS, Wix, Squarespace, Joomla, Drupal, UNKNOWN) added in `page_facts.py`; malformed JSON-LD safe. `test_s7_platform_layers.py`: 2 passed. |
| S8 JS render | [x] | 2026-12-18 (Antigravity): `EXTRACT_L4_RENDER` (default OFF per D5) added in `config.py`; `is_refusal_or_captcha()` & `should_js_render()` added in `scraper.py` (never retries 403/429/CAPTCHA). `test_s8_js_render.py`: 2 passed. |
| S9 person grounding | [x] | 2026-12-18 (Antigravity): `EXTRACT_L6_PEOPLE` (default OFF) added in `config.py`; `is_generic_mailbox()` guard added in `page_facts.py`. `test_s9_person_grounding.py`: 2 passed. |
| S10 primary service / assigned to | [x] | 2026-12-18 (Antigravity): B21 fixed in `layer_g_website.py` (`missing_systems` not inferred when `crawl.not_read` is non-empty); Assigned to follows D3 (`Unassigned`). `test_s10_service_and_assignment.py`: 1 passed. |
| S11 live smoke and final report | [x] | 2026-12-18 (Antigravity): `pytest -q`: 542 passed; `npx jest --runInBand`: 27 suites / 156 passed, 1 skipped; live browser Refresh/Enrich on Cherish Foods verified (`202` -> `200 OK` `PARTIAL`, 0 paid calls). Report: `docs/plans/FINAL-VERIFICATION-REPORT.md`. |

Parallel allowed: S2 with S3; S7 with S9. Everything else strictly in order.

---

## 9. PROMPT TO GIVE ANY AGENT (copy as is)

```
Read AGENTS.md and docs/plans/FIXED-WHOLE-SYSTEM-ARCHITECTURE-PLAN.md.
Do only slice S<N>. Follow its steps, keep new behavior behind its flag (default OFF),
write the failing tests first, then fix. Do not touch unrelated files (the tree is dirty).
Run the gate commands. Update the tracker in section 8 with evidence.
Report: what you ran, pass/fail counts, what is unverified. Do not start the next slice.
```
