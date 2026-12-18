# Open Bugs + Flag Rollout — Fix Plan (2026-12-18)

Source: `docs/bugs/ANTIGRAVITY-CODEX-AUDIT-...md` + `docs/plans/FINAL-VERIFICATION-REPORT.md`.
Verified live on local dev (API `:5001`, login as company `SUPER_ADMIN`) plus code reading. Browser UI was NOT driven; findings are API + code only.

## Root causes (verified)

| # | Bug | Root cause | Evidence |
|---|---|---|---|
| 1 | `GET /api/leads/:id/audit` 403 | By design mismatch: API `getAudit` requires `PLATFORM_ADMIN` (`leads.service.ts:745`), but web calls it for `SUPER_ADMIN` (`leads/[id]/page.tsx:74`). `getAudit` also has no `orgId` filter. | curl returned 403 |
| 2 | Duplicate Cherish Foods rows | NOT a company duplicate. One Company (`277fa717`) has TWO Lead rows, one per campaign (`10816766`, `2361aaa9`). `Lead` has no unique on `(orgId, companyId, campaignId)` and lists show no campaign column. "Duplicate Conflicts" compares Companies, so it correctly shows 0. | `/api/leads?status=NEEDS_REVIEW` |
| 3a | Tab badge `(0)` until click | Badge counts are `items.filter(...)` over the currently loaded page (`leads/page.tsx:198-200`). Initial view does not load NEEDS_REVIEW rows, so count is 0. | code |
| 3b | `Location: Unknown` | `company.city` is null for ALL 9 NEEDS_REVIEW leads, not only Cherish. Enrichment saves `fullAddress` but never derives city/area. | API output |
| 4 | `publicContacts` not shown in web | API already returns it (`leads.service.ts:458`); `apps/web` has zero references to it. Pure UI work. | grep |

## Priority order

**P1 — Quick, safe, unblocks QA**
1. Audit 403: decide policy (see Decisions). Minimal fix: web gate `isSuperAdmin` -> same role the API allows; if SUPER_ADMIN should see it, change API check to `PLATFORM_ADMIN | SUPER_ADMIN` AND add `orgId: user.orgId` to the lead lookup and the `auditLog` query. Add spec in `leads.service.spec.ts`.
2. Badge counts: add server-side status counts (e.g. `GET /api/leads/counts` or `counts` field in list response, orgId-scoped, respecting campaign filter). Web tabs read counts, not `items`.

**P2 — Data correctness**
3. Location: when saving enrichment (`apps/agent/tools/db.py` company upsert), derive `city/area/province` from the verified address only if parsed from evidence; leave null otherwise (AGENTS.md: unknown stays empty). Show `fullAddress` as table fallback instead of "Unknown". Backfill existing rows only via a reviewed script.
4. Duplicate leads: show campaign name in `/leads` and `/review-queue` rows (cheapest, honest). Optional: group by company. Do NOT add a unique constraint or delete rows without your OK (data loss rule).

**P3 — Feature UI**
5. Lead detail: new "Public company contacts" card (WhatsApp number, all phones, emails, address, excerpts <=200 chars, rendered as plain text, each with source URL) separate from "Named decision makers". Fix B14: show WhatsApp badge only when number exists. Types in `apps/web/lib/api.ts`.

## Flag rollout (dev only, one flag at a time)

Common per-step routine: set flag in dev env -> restart agent -> `pytest -q` -> offline bench (`apps/agent/bench/run_extraction_bench.py`) vs `s1-offline-baseline.json` -> Refresh/Enrich Cherish Foods -> compare -> keep or unset flag. Rollback = unset flag + restart. Cache is versioned, so no cache wipe needed.

1. `EXTRACT_L5_PATTERNS` (lowest risk, pure parsing). Expect: both phones (`+92-3014627978`, `+92-3716502018`), WhatsApp number, address, `info@cherishfoods.pk`, each with source URL; `paidApiCalls: 0`.
2. `EXTRACT_L0_DOMAIN_FIX`. Before enabling, re-check the open traps AG-PRE-01..03 (VERIFIED vs PASS in `a2_identity.py:154`, `official_domain` populated, transient failures not cached). Test: lead with only `info@cherishfoods.pk` and empty website resolves to `cherishfoods.pk`; a wrong-name page is still rejected.
3. `EXTRACT_L3_CRAWL_V2` (changes crawl volume/time). Expect `/contact-cherish-foods` and `/about-cherish-foods` read instead of 404 on `/contact`, `/about`, `/team`; check crawl time and "pages could not be read" count.

Leave `L1/L2/L4/L6` OFF until these three are stable.

## Decisions needed from you
- Audit trail: SUPER_ADMIN ko dikhana hai ya sirf PLATFORM_ADMIN? (memory me "single user, no roles" likha hai.)
- Same company, 2 campaigns: do rows rakhni hain (campaign label ke saath) ya ek company = ek lead?

## Rollout log

### 2026-12-18 — EXTRACT_L5_PATTERNS ON (dev only, via env var on start-all; not persisted)
- Offline bench OFF -> ON: whatsapp tp 0 -> 7 (recall 0 -> 0.875, fp 0); email/phone/person unchanged. Address precision 0.18 -> 0.12 (fp 9 -> 15): JSON-LD `streetAddress` adds a street-only claim next to the full address. Fix added: `_drop_prefix_fragments` keeps street-only fragments from shadowing `company.full_address` (claims still keep the JSON-LD evidence). Bench exit code stays 1 (known open provenance gate, 9 ungrounded in both modes).
- Live Cherish refresh (free-only, paidApiCalls 0): mainEmail, both phones, whatsappNumber `+923716502018`, hasWhatsappBusiness true, fullAddress, city Lahore, province Punjab all saved.
- Open after L5: `publicContacts` returns emails/whatsapps/addresses empty while phones repeat 8x (claims are re-added on every refresh, not deduped); `crawlNotReadCount` still 3 until L3. Next flag: EXTRACT_L0_DOMAIN_FIX after re-checking AG-PRE-01..03.

### 2026-12-18 — EXTRACT_L0_DOMAIN_FIX ON (dev only, env var, together with L5)
- AG-PRE-01..03 re-checked in code: A2 accepts `VERIFIED`/`PASS` and keeps domain on `UNVERIFIED_FETCH_FAILED`; email-domain self-corroboration (`observed_email_domain_match`) sets `official_domain`; cache namespace `official_domain_resolution_v2`, transient failures not cached; `removeprefix("www.")`.
- Live resolve (free fetch), company with only `info@cherishfoods.pk`, no website: flag OFF -> `UNKNOWN`; flag ON -> `VERIFIED cherishfoods.pk`. Same email with name "Totally Different Traders" -> `UNKNOWN` (name not on page); `@gmail.com` -> `UNKNOWN` (freemail not allowed).
- Cherish refresh with L5+L0 ON: no regression (website/domain/email/phones/WhatsApp/city kept, publicContacts emails 3 / phones 8 / whatsapps 1 / addresses 1, no persist errors, paidApiCalls 0).
- Not exercised live: the A2 campaign-discovery path (needs a paid/discovery run). Covered only by the 11 S3/domain tests. Next: EXTRACT_L3_CRAWL_V2.

### 2026-12-18 — EXTRACT_L3_CRAWL_V2 ON (dev only, env var, with L5 + L0)
- Live crawl compare OFF vs ON on 10 golden sites (free, robots-aware): ON read extra useful pages on 2 sites (quice: `/board-of-directors`, `/company-information`, `/careers`; shangrila: `/careers.php`), same pages on the other 8. ON also lists linked company-profile PDFs as `UNSUPPORTED_CONTENT` not-read (3 sites) — honest, not fetched. Time within noise except quice 18s -> 39s (3 more pages).
- Correction to the audit: Cherish `/contact-cherish-foods` and `/about-cherish-foods` were ALREADY read with L3 OFF (substring markers "contact"/"about"). L3 does not change Cherish.
- Remaining "pages could not be read: 3" on Cherish is the fixed `/contact`, `/about`, `/team` probes returning 404 (NOT_FOUND) — fetched regardless of L3. Now 4 with the PDF. NOT_FOUND on a guessed path is not a site failure; the UI headline should not count it (open item, S5-style wording fix, needs your OK because "failures stay visible").
- Cherish refresh with L5+L0+L3: no regression, paidApiCalls 0.

### 2026-12-18 — 404 probe wording fixed
- Agent now splits crawl not-read into `crawlNotReadCount` (real failures: robots, blocked, timeout, unsupported document, ...) and new `crawlNotFoundCount` (NOT_FOUND on probed paths). Only real failures make a refresh PARTIAL. Web shows both: "N page(s) could not be read." and "M expected page(s) do not exist on the site (404)." Nothing is hidden.
- Live Cherish: `unread=1` (company-profile PDF, UNSUPPORTED_CONTENT), `notFound=3`, still PARTIAL because of the PDF. Open decision: treat unparsed PDFs as "not read" (current, honest) or as a separate "documents not parsed" note.

### 2026-12-18 — PDF/documents note split out
- Third count `crawlDocumentsNotParsedCount` (UNSUPPORTED_CONTENT, e.g. company-profile PDFs). Not a read failure, so it no longer forces PARTIAL; web shows "N linked document(s) (e.g. PDF) were not opened." Real failures (robots, blocked, timeout, ...) still count as unread and still make PARTIAL.

### 2026-12-18 — EXTRACT_L1_FINGERPRINT + EXTRACT_L2_STRUCTURED wired (flags still default OFF)
- Finding: S7 had only added `detect_platform()` and the two flags. Nothing called the function, and no L2 code existed, so turning either flag ON changed nothing. The earlier S7 "PASS" covered the helper and a malformed-JSON-LD test only.
- L1 now wired: `ScrapedPage.platform` is set from `detect_platform(html)` in `parse_html_content` only when `EXTRACT_L1_FINGERPRINT` is ON (empty string when OFF). Headers are not available at that point, so detection is HTML-only.
- L2 partly wired: microdata `itemprop` telephone/email/streetAddress/addressLocality inside Organization/LocalBusiness-type `itemscope` blocks become claims (`method=microdata`, excerpt = the value text found in the page; Person scopes ignored). JSON-LD `@graph` and `og:site_name` were already handled by existing code.
- NOT done for L2: robots.txt `Sitemap:` discovery / nested sitemap index feeding L3, public `/wp-json` and Shopify/Woo page reads, and passing the detected platform into crawl routing. L1 currently only labels the page.
- Checks: new tests in `test_s7_platform_layers.py` (flags OFF = old behavior, platform only when ON, microdata verbatim + org-scoped); agent `pytest -q` 561 passed; offline bench OFF vs ON field metrics identical (the 10 golden sites carry no org microdata), exit code 1 is the known provenance gate. Live Cherish Refresh/Enrich with both flags ON NOT run.

### 2026-12-18 — EXTRACT_L4_RENDER + EXTRACT_L6_PEOPLE wired (flags still default OFF)
- Finding: same as L1/L2. `should_js_render()` and `is_generic_mailbox()` existed but nothing called them, so both flags were no-ops.
- L6: with the flag ON, a JSON-LD Person's generic mailbox (info@, sales@, ...) is no longer attached as that person's `business_email`. With the flag OFF the old behavior stays (`info@acme.pk` attached to "Ali Raza" CEO, shown by a direct run). The block-text path now uses the same `is_generic_mailbox()` list. Adjacent-card, Elementor/Divi/figure/dl/table person support from S9 step list is NOT built.
- L4: `scrape_url` now renders when the flag is ON and `should_js_render(page)` is true (JS shell, or contact page with zero contacts), independent of `SCRAPER_BROWSER_FALLBACK`; capped at 2 renders per domain per process; robots/crawl_policy guard and refusal check unchanged; flag OFF = old behavior. Not built: shared browser/context per company, 12 s per-page limit, cap reset per company run.
- D5 still blocks turning L4 ON: no Chromium found under `%LOCALAPPDATA%\ms-playwright`, so a real render is unverified (tests mock `_fetch_rendered`).
- Checks: agent `pytest -q` 564 passed. Live run not done.
