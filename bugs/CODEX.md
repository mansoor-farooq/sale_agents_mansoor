# Codex QA Audit — 2026-12-18

## Verdict
**Readiness: controlled pilot, not yet dependable for location-sensitive campaigns.** Login, dispatch, evidence-backed research, campaign filtering and lead persistence worked; a confirmed geography defect returned an out-of-city company. No application source code was changed.

## Live run — internal browser
- Logged into InfoTech Solutions; saw aggregate counts only for earlier campaigns and opened no previous lead details.
- Created `Codex QA One Fresh Lead 2026-12-18` (`92f89f83-5030-40ef-b16c-79f62a0f9327`): Pakistan/Sindh/Hyderabad, Manufacturing, Custom ERP Software Development, Best Quality, `maxCompanies=1`; reusable-template save off.
- Final: **Completed / Partial**, discovered 1, researched 1, linked 1, qualified 0, 2 discovery errors. Campaign card/detail and filtered `View all` agreed on counts.
- Sole new lead: **Cherish Foods** (`cherishfoods.pk`), shown as Lahore, Punjab; its first-party website evidence also says Lahore. It remained `NEEDS_REVIEW` (score 52); no approval, assignment or outreach.
- Evidence/contact panels rendered public company channels but no named decision maker or verified personal email; attribution, service-opportunity and activity views opened.
- OSM showed `ERROR`: Overpass HTTP 502 and a fallback JSON decode error. Wikidata supplied the candidate. Pre-run readiness showed 2/2 connectors, last checked 12/17.

## Confirmed bugs
### P1 — Wikidata ignores selected city/province
The Hyderabad campaign used its only slot on a Lahore company. Live config contained Hyderabad/Sindh, but `_build_query` filters country and industry only; `discover` consumes country, industry and limit without applying city/province/area (`apps/agent/sources/layer_l_wikidata.py:95-147`). Existing query tests cover country/industry and limit, not geography (`apps/agent/tests/test_wikidata_query_filters.py`). **Fix:** apply geography in the source query where possible and fail closed after enrichment before saving/linking; add an off-city regression at `maxCompanies=1`.
### P2 — DM Reachability score conflicts with evidence detail
The lead showed **90% DM Reachability** while the same panel showed **0 DMs, 0 verified emails**; its Decision Makers view also said none were linked. The API returns stored `contactAvailability` but builds detail counts from current lead relations (`apps/api/src/leads/leads.service.ts:1390-1410`). Verify score refresh/mapping and make the score consistent with its explanation.

## Operational findings
- OSM failed upstream; the failure was visible and Wikidata fallback saved one lead. “2/2 connectors ready” did not predict this run’s OSM availability.
- Saved does not mean qualified: this run correctly left its lead in Needs Review with 0 qualified.
- `FREE_ONLY_LOCKDOWN=True` blocks paid/AI provider paths (`apps/agent/tools/provider_policy.py`); no paid upgrade was enabled or exercised.

## Demonstrated capabilities
Workspace modules include Dashboard, Workbench, Leads, Companies, Campaigns, Pipeline, Review Queue, Analytics, Team Users, Company Services and Security. Campaign criteria cover service, geography, industry, quality mode, company cap, automatic free-source readiness and optional playbook save. Lead workflow includes public-source website research, linked evidence/signals, scoring/status, campaign attribution/filtering, decision-maker view, follow-up controls, notes/audit view and export links.

## Verification
- From `apps/agent`: `.\.venv\Scripts\python.exe -m pytest -q` — **564 passed** (110.95s; sandbox attempts hit Windows temp permissions, escalated run passed).
- From `apps/api`: `npx jest --runInBand` — **27 suites passed, 1 skipped; 158 tests passed, 1 skipped**.
- `pnpm typecheck` — **4/4 tasks successful**. `pnpm lint` — exit 0, no errors; API had 152 warnings and web had a `rawCompanies`/`useMemo` dependency warning.
- `.\node_modules\.bin\turbo.cmd run build` — sandbox worker spawn failed (`EPERM`); elevated retry passed **3/3 tasks**, Next.js generated **25/25** pages; existing Companies-page `useMemo` warning remains.
- Live UI covered login, one capped campaign, its details/failures, filtered lead list and that lead’s evidence/decision-maker/service-opportunity/activity panels.

## Limits and next update
**NOT VERIFIED:** every screen’s interactions, visual/screenshot QA (browser screenshot capture unavailable), injected empty/failure states, role-by-role access, paid-provider behavior, contact verification or outreach. Before higher-credit use, enforce geography before save; add per-tenant budgets/hard caps, provider allowlists, cost preview/approval, bounded retries/timeouts, per-source health telemetry and explicit fallback policy. Keep sending disabled by default. Existing untracked `.gravitas/` was left untouched.
