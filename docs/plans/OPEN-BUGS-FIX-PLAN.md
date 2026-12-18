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
