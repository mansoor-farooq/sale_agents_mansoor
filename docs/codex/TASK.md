# Task: wire the owner-confirmed, versioned ICP into the shadow decision

Read [AGENTS.md](../../AGENTS.md) and
[`skills/evidence-engineer.md`](skills/evidence-engineer.md) first.

**Skill:** `evidence-engineer` (the single contract — build loop, grounding,
verification, safety, evidence rules and the self-review gate).

## Why this slice

`evaluate_eligibility` already accepts a versioned `IcpPolicy`
([tools/eligibility.py:53](../../apps/agent/tools/eligibility.py:53)) and the
decision already records `icp_id` / `icp_version`
([tools/eligibility.py:140](../../apps/agent/tools/eligibility.py:140)). But the
shadow path never passes a real policy: `build_shadow_decision` hardcodes an empty,
**unconfirmed** `IcpPolicy()`
([tools/evidence_shadow.py:52](../../apps/agent/tools/evidence_shadow.py:52)),
and A8 calls it with no policy
([agents/a8_scorer.py:205](../../apps/agent/agents/a8_scorer.py:205)). So a
shadow decision can never reflect the owner-confirmed, versioned ICP. This slice
carries the policy through — nothing more.

## Scope boundary (read before you widen anything)

- **Shadow mode only.** This slice still cannot accept or reject a lead or change
  any legacy score, status, category or review reason. It only changes what the
  `evidenceShadow` audit records.
- **Exclusion wiring (E2) is a *later* slice.** Leave
  `exclusion_checked=False` in `build_shadow_decision` exactly as it is. Do not
  touch exclusion logic here.
- **Populating the policy from the API's `SavedIcp` is a *later* slice.** This
  slice reads the policy from an agent-state key; wiring the API dispatch to fill
  that key is not in scope. Until it is filled, behaviour is unchanged.

## Files you may change

1. `apps/agent/tools/evidence_shadow.py` — only `build_shadow_decision`: add an
   optional `policy` parameter and use it.
2. `apps/agent/agents/a8_scorer.py` — only the scoring run method: read the policy
   from state and pass it to `build_shadow_decision`. You may add imports for the
   symbols you use.
3. `apps/agent/tests/test_claims_eligibility.py` — **append** the new tests at the
   end. Nothing else.

Nothing else.

## Decisions (already made, do not change them)

- **Signature:** `build_shadow_decision(company, *, org_id, policy=None, now=None)`
  where `policy: IcpPolicy | None`. When `policy is None`, use `IcpPolicy()` —
  i.e. today's exact behaviour. When a policy is given, pass **that** policy to
  `evaluate_eligibility` in place of the hardcoded `IcpPolicy()`.
- **State key:** A8 reads the policy from `state.get("icp_policy")`. Parse it with
  `IcpPolicy.model_validate(...)`. If the key is absent, falsy, or invalid
  (`ValidationError | TypeError | ValueError`), fall back to `policy=None` — never
  raise, never crash scoring. A malformed policy must not block the legacy lead.
- **No defaulting a policy into existence.** An absent or unconfirmed policy stays
  unconfirmed. The system must not invent a confirmed ICP; that is the
  `grounding` "unknown stays empty" rule applied to targeting.
- Keep `exclusion_checked=False` and the claim/source parsing in
  `build_shadow_decision` unchanged.

## Existing tests that must still pass unchanged

Run `pytest -q` and confirm every currently-passing test still passes, with **no
edit to any existing test body, assertion or id**. In particular, these pin the
default (no-policy) path and must stay green exactly as written:

- `test_scorer_records_shadow_decision_without_changing_legacy_ranking` — passes
  no `icp_policy` in state, so the default unconfirmed policy still makes rule
  `E0` `UNKNOWN` and the shadow outcome `NEEDS_EVIDENCE`, and the legacy
  `status == "QUALIFIED"` / `lead_score >= 60` are untouched.
- `test_shadow_payload_rejects_unvalidated_or_foreign_claims_without_crashing`,
  `test_shadow_reports_malformed_bundles_without_blocking_legacy_scoring`,
  `test_shadow_audit_drops_raw_source_text_and_foreign_source_metadata`,
  `test_shadow_keeps_unverified_and_stale_claims_for_audit_without_using_them`
  — all call `build_shadow_decision(..., org_id=ORG, now=NOW)` with no policy and
  must behave identically.

If any of these would change, your implementation is wrong — fix the code, not the
test.

## New tests to append

Reuse the module's existing helpers (`_claim`, `_policy`, `_facts`, `NOW`, `ORG`,
`COMPANY`). Append these four tests at the end of the file:

1. **A confirmed, versioned policy flows into the shadow decision.**
   Build a company whose `raw_data["evidence_claims"]` is `_facts()` dumped to
   JSON. Call `build_shadow_decision(company, org_id=ORG, policy=_policy(id="pilot",
   version=3), now=NOW)`. Assert `decision["icp_id"] == "pilot"`,
   `decision["icp_version"] == 3`, rule `E0` result is `"PASS"`, and the outcome is
   `"NEEDS_EVIDENCE"` (exclusion is still unchecked, so it cannot be `ACCEPTED`
   this slice).

2. **The default path is unchanged when no policy is given.**
   Same company, call `build_shadow_decision(company, org_id=ORG, now=NOW)`. Assert
   `decision["icp_id"] == "UNCONFIRMED"`, `decision["icp_version"] == 1`, rule
   `E0` result is `"UNKNOWN"`, outcome `"NEEDS_EVIDENCE"`.

3. **A8 reads `state["icp_policy"]` and passes it through, without touching legacy
   ranking.** Mirror `test_scorer_records_shadow_decision_without_changing_legacy_ranking`,
   but add `"icp_policy": _policy(id="pilot", version=3).model_dump(mode="json")`
   to the state dict. Assert the lead's `metadata["evidenceShadow"]["decision"]`
   has `icp_version == 3` and `icp_id == "pilot"`, **and** the legacy
   `status == "QUALIFIED"` and `lead_score >= 60` are unchanged.

4. **A malformed `state["icp_policy"]` is ignored safely.** Same as test 3 but with
   `"icp_policy": {"version": 0}` (invalid: `version` must be `>= 1`). Assert
   scoring does not raise, the shadow decision falls back to `icp_id ==
   "UNCONFIRMED"` with rule `E0` `"UNKNOWN"`, and the legacy `status ==
   "QUALIFIED"` / `lead_score >= 60` are unchanged.

Write each as a plain `def test_...` (no shared parametrize needed). `IcpPolicy`,
`build_shadow_decision`, `evaluate_eligibility` and `LeadScoringAgent` are imported
inside the existing tests the same way — import them locally in yours to match.

## Done when

- `pytest -q` for the agent: record the pre-change count from your own run; after
  appending the 4 new tests the total is **pre-change + 4 passed, 0 failed, 0
  skipped**. (Do not assert a number you did not see — read it from your run and
  report both.)
- `cd apps/api; npx jest` is unaffected by this slice; run it and report the
  summary to show nothing regressed.
- `git diff` shows changes only in the three files above, only the lines this task
  needs, and **no change to any existing test**.
- No live provider call, no `.env` read, no new dependency, no migration or seed,
  no forbidden git command.

## Owner-approved follow-on: Phase 3 reviewer and dispatch hardening

This follow-on is the active scope for this run and supersedes the earlier
three-file limit only for the files listed here.

### Scope

1. `apps/web/app/(dashboard)/review-queue/page.tsx` — read the persisted
   `scoringBreakdown._evidenceShadow` defensively and show its shadow outcome,
   ICP id/version, PASS/FAIL/UNKNOWN rule results, linked claim excerpts and
   source URLs, source/retrieval dates, and evidence issues on each review card.
   Malformed or absent shadow data must not break the queue. Keep review actions
   and legacy lead status/score behavior unchanged.
2. `apps/web/lib/types.ts` — describe the JSON `scoringBreakdown` value safely
   so the nested shadow payload is not typed as numeric-only.
3. `apps/web/lib/api.ts` — mark the preview response `website` as optional
   because blocked requests do not return that field.
4. `apps/web/app/(dashboard)/companies/page.tsx` — render a safe company label
   for `NOT_ALLOWED` preview results that have no `website`; never call `new URL`
   with an absent or invalid website. Keep the denial reason visible.
5. `apps/agent/main.py` — type `DispatchCampaignRequest.exclusionEntries` as
   `list[dict[str, Any]]` so nullable database fields such as `reason: null` pass
   request validation without dropping the entry.
6. `apps/agent/tests/test_health.py` — append a request regression test proving
   an exclusion entry with `reason: null` is accepted and forwarded intact.

### Done when

- Agent full pytest suite passes.
- API full Jest suite passes (use `--runInBand` if worker spawning is denied).
- Web typecheck and production build pass.
- Diff is limited to the six files listed above, aside from this task file.
- No live provider or browser calls, no database migration/seed, no new
  dependency, and no change to lead scoring, status, or review actions.

### Report

List changed files, summarize the diff, quote the exact final test output lines,
and name any live browser or provider behavior that was not run.

## Report

Files changed, the diff, the exact last lines of both test commands, and a
"what I did not do" section that explicitly names the two deferred slices
(exclusion/E2 wiring, and populating `state["icp_policy"]` from the API's
`SavedIcp`).

## Owner-approved follow-on: E2 exact suppression matching

This is the active scope for the user's “start next phase” request. Existing
code already passes organization-scoped `SuppressionEntry` values through
campaign dispatch and marks exact matches as shadow E2 FAIL. Keep non-matches
UNKNOWN because complete customer/competitor lists have not been supplied.

### Files allowed for this slice

1. `apps/agent/tools/evidence_shadow.py` — widen the suppression-entry value
   annotation to accept nullable/non-string metadata while still validating
   `entryType` and `value` before comparison.
2. `apps/agent/tests/test_claims_eligibility.py` — append coverage for all exact
   suppression match types and a matching entry whose optional reason is null.
3. `apps/api/src/campaigns/campaigns.service.spec.ts` — append coverage proving
   suppression entries are fetched with the authenticated `orgId` and forwarded
   intact to the agent dispatch.
4. `docs/codex/tasks/README.md` — mark E2 as partial and preserve its open list
   completeness dependency.

### Safety and completion boundary

- Shadow-only. Do not change lead score, legacy status, approval, or export.
- A matching suppression entry is E2 FAIL. A non-match stays UNKNOWN.
- Do not invent or treat an incomplete suppression table as a complete customer
  or competitor exclusion list.
- Do not run migrations, seeds, providers, or live browser calls.
- Run the full agent pytest and API Jest suites, then re-read the diff and report
  exact summaries and the open human input.

## Owner-approved follow-on: Phase 4 follow-up to deal lifecycle

The user chose explicit rep-driven conversion. Completing a follow-up must not
automatically create a deal. A rep or manager reviews deal details and confirms
conversion from a completed follow-up.

### Files allowed for this slice

1. `apps/api/src/workbench/dto/workbench.dto.ts` — add a validated conversion
   body with required title and optional stage, value, expected close date, and
   next step.
2. `apps/api/src/workbench/workbench.controller.ts` — add a route to convert a
   completed task into a deal, retaining Workbench and pipeline module guards.
3. `apps/api/src/workbench/workbench.service.ts` — return recent completed tasks;
   enforce organization and rep ownership; transactionally change only a
   COMPLETED task to CONVERTED and create its linked deal; reject repeated or
   incomplete conversions; audit the conversion and source task.
4. `apps/api/src/workbench/workbench.service.spec.ts` — append tests for happy
   path, non-completed task rejection, and duplicate/concurrent conversion.
5. `apps/web/app/(dashboard)/workbench/page.tsx` — show completed follow-ups and
   an explicit conversion action; require rep confirmation of the deal title;
   leave unknown deal value empty and display zero as unestimated.
6. `apps/web/lib/api.ts` — call the conversion route.
7. `apps/web/lib/types.ts` — type recent completed tasks and conversion payloads.

### Safety boundary

- No database schema or migration change. Use the existing SalesTask string
  status and Deal fields.
- No made-up deal title/value/close date. The rep confirms title; blank value
  remains unestimated.
- Keep task and lead organization/ownership checks. Do not modify legacy lead
  status or score.
- Conversion is idempotent per task: only a COMPLETED task can be converted;
  transactionally claim it as CONVERTED before creating the deal.
- Run API Jest and web typecheck/build. Do not run live browser/provider calls.

## Owner-approved follow-on: Phase 5 sales dashboard and pilot reconciliation

The user approved the next slice as “Sales Dashboard & Pilot Reconciliation.”
The app has no explicit pilot flag, so this slice presents the 10 most recently
updated, non-deleted campaigns as the pilot review set and labels the comparison
precisely. It reconciles each campaign's persisted `totalQualified` run counter
against organization-scoped Lead rows linked to that campaign.

### Files allowed for this slice

1. `apps/api/src/analytics/analytics.service.ts` — add a read-only reconciliation
   query. Scope campaigns and grouped leads by authenticated `orgId`; exclude
   soft-deleted campaigns; return recorded qualified count, linked lead count,
   variance, and MATCH/REVIEW per campaign.
2. `apps/api/src/analytics/analytics.controller.ts` — expose the read-only
   analytics endpoint under existing controller role/module guards.
3. `apps/api/src/analytics/analytics.service.spec.ts` — add tests for tenant and
   deletion scoping, matching/mismatching counters, and the empty-campaign case.
4. `apps/web/lib/types.ts` — type the reconciliation response.
5. `apps/web/lib/api.ts` — call the reconciliation endpoint.
6. `apps/web/app/(dashboard)/dashboard/page.tsx` — show a dashboard reconciliation
   panel with status, recorded count, linked Lead row count and variance. Show
   loading, empty and request-error states; do not present failures as zero.

### Safety and completion boundary

- Read-only analytics; no campaign/lead mutation, no score/status changes, no
  export, no invented pilot flag, and no database schema/migration change.
- Reconciliation compares the persisted campaign run counter to currently
  linked Lead rows; it does not claim to establish lead quality or sales outcome.
- Run API Jest and web typecheck/build. No live provider/browser calls.

## Owner-approved follow-on: Hybrid lead flow — Slice 1 only

Implement the single-lead on-demand free enrichment slice. Campaign pipeline
reordering and the A3 split are explicitly deferred to a later slice.

### Files allowed for this slice

1. `apps/agent/main.py` — add authenticated internal start/status endpoints for
   one lead; verify org and SALES_REP assignment; deduplicate concurrent runs by
   `(orgId, leadId)`; force `free_only` for the job.
2. `apps/agent/tools/db.py` — load the scoped lead/company context and persist
   observed company contacts and decision makers linked to that exact `leadId`,
   without changing lead score/status or creating another lead.
3. `apps/agent/agents/a5_dm_finder.py` — honor `free_only`: use public observed
   snippets only, with active search, commercial contacts, and LLM extraction off.
4. `apps/agent/agents/a7_verification.py` and
   `apps/agent/tools/email_verify.py` — skip paid email verification in
   `free_only`; an MX result may be `LIKELY_VALID`, never mailbox `VERIFIED`.
5. `apps/agent/tests/test_health.py` and new
   `apps/agent/tests/test_lead_enrichment.py` — cover internal auth, tenant and
   rep ownership, in-flight dedupe/status, same-lead persistence, source-backed
   extraction, and the no-paid-provider path using mocks.
6. `apps/api/src/leads/leads.controller.ts` and
   `apps/api/src/leads/leads.service.ts` — expose `POST /leads/:id/enrich` and
   `GET /leads/:id/enrich/status`, enforce org/rep ownership on both, dispatch
   to the internal agent, and surface dispatch failures.
7. `apps/api/src/leads/leads.service.spec.ts` — append role, tenant, dedupe,
   dispatch and failure tests; do not edit existing tests.
8. `apps/web/app/(dashboard)/leads/[id]/page.tsx`, `apps/web/lib/api.ts`,
   `apps/web/lib/types.ts`, and `apps/web/hooks/useLeads.ts` — add the lead
   Refresh/Enrich action, queued/running/success/failure states, poll job status,
   and refresh the lead query when complete.

### Safety and completion boundary

- No schema migration, seed, fabricated facts, paid API call, or live test call.
- Free-only is explicit and server-forced for this path; do not trust a client
  flag. No Serper/Tavily/Brave, Apollo/Prospeo/CUFinder/Hunter, LLM, or
  ZeroBounce calls. Public website fetch remains subject to existing crawl policy.
- Strict `orgId` and current SALES_REP assignment checks apply to both start and
  status endpoints. Concurrent requests for the same lead share one active job.
- Persist only source-backed observations to the existing company and
  decision-maker records and link them to the exact lead. Preserve lead status
  and score. MX must not set email status to `VERIFIED`.
- Run full agent pytest, API Jest, web typecheck and production build.
- Slice 2 (campaign ICP-fit gate/A3 split) remains out of scope. When started,
  existing legacy tests must remain unchanged and paths without a confirmed
  `icp_policy` must keep their current behavior.

## Owner-approved follow-on: Hybrid campaign company-fit gate — Slice 2

Implement confirmed-policy company-fit gating and split A3 company research from
post-gate website contact extraction. This section supersedes the previous
Slice 1-only boundary for this run. No existing test may be edited, skipped,
weakened, or deleted; add regression tests only.

### Files allowed for this slice

1. `apps/agent/orchestrator/graph.py` and `apps/agent/orchestrator/state.py` —
   add the fit-gate and post-gate A3 contact stage before A5; retain all company
   rows for scoring and persistence while making contact eligibility explicit.
2. `apps/agent/orchestrator/nodes.py` — evaluate the confirmed policy against
   validated observed claims, ignore contact-only E7 in the company-fit decision,
   still block exact E2 suppressions, and route only PASS company-fit rows to
   contact extraction and A5–A7.
3. `apps/agent/agents/a3_research.py` — run company-only research before the
   gate for confirmed policies and add a post-gate website contact research agent.
4. `apps/agent/sources/waterfall.py`, `apps/agent/sources/layer_g_website.py`,
   and `apps/agent/tools/crawler.py` — separate website company-fact crawling
   from website contact/team extraction and exclude contact/team paths before
   PASS; legacy default calls retain their current full behavior.
5. `apps/agent/tools/eligibility.py` — add a deterministic company-fit outcome
   over the company rules only (E0, E1, E3, E4, E4B, E5, E6, E8); E2 exact
   suppression FAIL blocks separately and E7 remains for post-contact review.
6. `apps/agent/orchestrator/state.py` — type the gate decision/eligible company
   keys needed by later nodes.
7. `apps/agent/tests/test_claims_eligibility.py`,
   `apps/agent/tests/test_pipeline.py`, and new
   `apps/agent/tests/test_company_fit_gate.py` — append/add coverage for PASS,
   FAIL, UNKNOWN, suppression, no-contact extraction before PASS, post-gate
   contact extraction, and unchanged absent/unconfirmed-policy legacy behavior.
8. `apps/web/app/(dashboard)/leads/[id]/page.tsx` — gate the rep enrichment
   affordance on current assignment so an unassigned rep does not mount/poll it.

### Safety and completion boundary

- Gate only on validated, current, source-backed `OBSERVED` company claims.
  Search filters, user-entered fields, model inferences, predicted facts, and
  contacts cannot satisfy company-fit rules.
- Only company-fit `PASS` companies may run the second website contact pass and
  A5–A7. Missing facts stay `UNKNOWN` / `NEEDS_EVIDENCE`; no contact crawl occurs.
- Exact suppression E2 FAIL also blocks contact work. E2 unknown due incomplete
  lists is not relabeled as a fit failure; the final shadow decision keeps it
  visible. Contact-dependent E7 is evaluated after extraction.
- Absent, malformed, or unconfirmed `icp_policy` must preserve the existing A3
  full waterfall and A5–A7 path. Keep all existing tests unchanged.
- No schema migration, new dependency, fake production data, or paid provider
  call in tests. Confirmed-policy contact extraction must stay on the public
  website path and must not invoke commercial contacts, active search, LLM, or
  ZeroBounce.
- Run full agent pytest, API Jest, web typecheck and production build. Slice 3
  remains deferred.

## Owner-approved follow-on: Evidence-backed company-fit claim extraction

Extend the website evidence pipeline so confirmed ICP company-fit checks can use
explicit company facts in first-party website content. Preserve the evidence
contract: only values directly present in structured data or a tightly scoped
first-party statement become OBSERVED claims. Do not infer company status from a
website being reachable, infer industry from search terms, or treat a mention as
an operation. Unsupported/missing facts remain UNKNOWN.

SavedIcp dispatch is already wired in `campaigns.service.ts` and `main.py`, and
the API spec currently checks the saved policy snapshot in the dispatch body.
Verify that path and its existing test; change it only if the current source
disproves this note.

### Files allowed for this slice

1. `apps/agent/tools/page_facts.py` — propose claims from explicit JSON-LD
   organization properties and conservative first-party operation statements;
   include exact source passage, URL, retrieval time and extraction method.
2. `apps/agent/tools/claims.py` — map the supported proposal fields to the
   existing validated company claim fields. Keep excerpt, tenant, host, basis,
   and freshness validation in place.
3. `apps/agent/tools/eligibility.py` — make E1 PASS only on a validated, current
   `company.operation` claim; let `entity_type` alone remain UNKNOWN and FAIL
   only explicit excluded types. Do not weaken other company-fit rules.
4. New `apps/agent/tests/test_company_fit_extraction.py` — append no fixture
   data to production; use synthetic HTML/schema documents to test supported
   city, industry, business type and operation claims, and negated/unrelated/
   ambiguous text rejection. Cover schema `@type` alone and with current
   operation evidence, plus stale operation evidence.
5. `apps/agent/tests/test_health.py` — append an offline internal-dispatch test
   proving a confirmed `icp_policy` survives config filtering and is copied into
   the graph's top-level state key.
6. `apps/agent/tools/scraper.py` — retain original fetched HTML only in the
   in-memory `ScrapedPage` needed to ground JSON-LD excerpts; do not serialize,
   cache or persist that raw HTML.

### Safety and completion boundary

- No LLM/provider use, external fetch in tests, new dependency, migration, or
  seed. Tests must remain offline.
- Search filters, policy values, company model defaults, and text mentions alone
  cannot become facts. Claims must cite exact source passages from fetched HTML
  and pass the existing validator. Do not validate a reconstructed JSON dump
  against itself.
- JSON-LD `@type` is classification only. It does not prove current operation;
  inaccessible/expired pages, negations and ambiguous statements do not prove
  company operation.
- Preserve existing tests unchanged. Run full agent pytest, API Jest, web
  typecheck and production build.
- Report which ICP fields the extractor can now support and which remain
  UNKNOWN without an explicit website statement/source.

## Owner-approved read-only four-site FMCG pilot

Run one bounded live public-website pilot for the four URLs and exact confirmed
ICP supplied by the user in chat. Use the local company-fit-only crawler; no
contact/team path may be fetched unless the deterministic fit gate returns
PASS. The user confirms both customer and competitor exclusion lists are
complete and empty, so E2 is checked as complete for this pilot only.

Do not call paid search/contact/verification providers, do not persist results
to the database, do not mutate the SavedIcp, and do not invent/fill absent ICP
criteria. Employee count is unconstrained; target services were not supplied
and must stay empty. Report observed claims, exact source URLs, all requested
rule results, crawl errors/missing fields, and contacts only from companies
that pass and receive the second contact crawl.

## Owner-approved pilot fixes

Fix excluded contact path matching, verbatim metadata and visible company fact
extraction, and add offline regression tests without editing existing tests.
Allowed: `apps/agent/tools/crawler.py`, `scraper.py`, `page_facts.py`,
`claims.py`, `apps/agent/sources/layer_g_website.py`, and new test files in
`apps/agent/tests`. Keep current evidence/tenant rules, no paid APIs or fake
facts. Run full agent pytest and API Jest. Repeat the four-site pilot only
after the boundary tests and agent suite pass, with the target services the
owner supplied; contacts may only be fetched after company-fit PASS.

## Owner-approved grounded extraction follow-on

Implement multivalue eligibility, exact raw meta excerpts, optional grounded LLM
proposals and preview contact deduplication, with new offline tests. Allowed:
`apps/agent/tools/eligibility.py`, `page_facts.py`, `claims.py`,
`apps/agent/sources/layer_g_website.py`, `apps/agent/agents/a3_research.py`,
`apps/agent/sources/waterfall.py`, `apps/agent/main.py`, and new test files.
Existing tests cannot be edited. Run full pytest and API Jest in-band. LLM is
explicit opt-in, mock it in tests, and never treat a quote match as proof of an
unsupported attribution or semantic classification.

## Owner-approved follow-on: Search-query pollution guardrails + live UI audit fixes

### Scope

1. Keep discovery queries buyer-focused on industry, business type, city/area,
   and country. Do not mix `serviceKeywords` into search queries; reserve them
   for post-crawl opportunity matching.
2. Reject known third-party job boards, trade/B2B aggregators, real-estate,
   stock-screening, and geolocation domains from company discovery. Reject
   telemetry and placeholder addresses from company email claims.
3. Count only `NEEDS_REVIEW` in the dashboard `awaitingReview` KPI.
4. Avoid dashboard campaign queries for roles without campaign access and avoid
   the restricted services-settings request for `SALES_REP` on the leads page.

### Allowed files

- `apps/agent/tools/query_builder.py`
- `apps/agent/sources/layer_e_search.py`
- `apps/agent/tools/page_facts.py`
- `apps/agent/sources/layer_g_website.py`
- `apps/agent/tests/test_search_hygiene.py` (new offline tests only)
- `apps/api/src/analytics/analytics.service.ts`
- `apps/api/src/analytics/analytics.service.spec.ts`
- `apps/web/app/(dashboard)/dashboard/page.tsx`
- `apps/web/app/(dashboard)/leads/page.tsx`
- `apps/web/components/leads/LeadFilters.tsx`
- `docs/codex/TASK.md`

### Safety and verification

- Do not edit, skip, or weaken existing tests. No migrations, seeds, new
  dependencies, or live paid API calls.
- Run agent `pytest -q`, API `npx jest --runInBand`, web `pnpm typecheck`, and
  web `pnpm build`; report exact summaries and any checks not completed.

## Owner-approved Independent Sales Data Engine — Day 1

### Scope: Provider firewall + truth baseline

Implement a production-only free-provider policy for campaign and on-demand
enrichment execution. Paid search, paid B2B/contact, Google Places, ZeroBounce,
and non-Gemini LLM providers must be stopped before cache/network access and
recorded as `BLOCKED` with a distinct policy reason. Existing provider keys stay
untouched. Gemini's daily call cap and RPM default to zero; generic LLM calls
are not allowed in this slice because Gemini is reserved for the later final
evidence-validation slice. Free DNS/MX may report only `LIKELY_VALID`, never
mailbox verification. Existing adapter tests that use mocked providers remain
unchanged and runnable outside the production free-only context.

Add an offline benchmark harness with empty schema-only seeds/gold inputs. If no
human-labeled gold rows exist, its report must mark precision as unverified;
do not create synthetic companies or facts. Do not run a real campaign or paid
provider call in this slice.

### Allowed files

- `apps/agent/config.py`
- `apps/agent/tools/run_context.py`
- `apps/agent/tools/provider_policy.py` (new)
- `apps/agent/sources/layer_e_search.py`
- `apps/agent/sources/layer_i_b2b.py`
- `apps/agent/sources/layer_k_places.py`
- `apps/agent/tools/email_verify.py`
- `apps/agent/tools/llm.py`
- `apps/agent/main.py`
- `apps/agent/tests/test_provider_policy.py` (new offline tests only)
- `apps/agent/tests/conftest.py` (provider allowlist only for existing mocked tests)
- `apps/agent/bench/__init__.py` (new)
- `apps/agent/bench/seeds.csv` (schema only)
- `apps/agent/bench/gold.csv` (schema only)
- `apps/agent/bench/run_bench.py` (new)
- `apps/agent/bench/report.py` (new)
- `apps/agent/bench/runs/*.json` and `apps/agent/bench/reports/*.md` (generated
  Day 1 baseline output only; empty inputs mean all quality metrics stay unverified)
- `apps/agent/bench/review/day1_git_diff.patch`,
  `day1_git_diff_stat.txt`, and `day1_untracked_files.patch` (generated audit bundle)
- `docs/codex/TASK.md`

### Safety, review, and verification

- Do not edit/skip/xfail/loosen existing tests. No migration, seed, dependency,
  `.env` change, external paid-provider call, or real campaign run.
- Antigravity's 2026-12-11 pre-code adversarial review approved implementation;
  preserve its binding conditions. Day 1 was closed after Antigravity's
  2026-12-11 post-code audit replied PASS.
- Before that audit, provide the full `git diff --stat`, `git diff`, and the
  contents of new untracked files for review.
- Run agent `pytest -q` and API `npx jest --runInBand`; report exact summaries,
  changed files, final diff, and anything not run.

## Owner-approved Independent Sales Data Engine — Day 2

### Scope: Free discovery sources + provenance

Build source-backed free discovery and attribution while preserving the Day 1
provider firewall. Add a batched, rate-limited Wikidata candidate source using
official website (P856), country, and industry statements. Harden existing OSM
discovery with polite User-Agent, caching, rate limits, and ODbL attribution.
Keep OSM campaign city/country/industry criteria in `target_criteria`; only
explicit OSM tags may populate company location or category facts.
Fix live chamber discovery so campaign city/industry filters remain in
`target_criteria` and are never copied into company facts unless the chamber row
explicitly supplies them. Keep SECP `INDICATOR_ONLY`; keep FBR `ATL_IMPORT` and
record its explicit file date as `source_record_date`.

Every source provenance record must contain `source`, `status`, `source_url`,
`retrieved_at`, `source_record_date`, `license_note`, `parser_version`, and
`error`. `retrieved_at` is the retrieval/ingestion time and must never be labeled
as the company's last-updated date. Unknown source record dates remain null.

### Allowed files

- `apps/agent/sources/base.py`
- `apps/agent/sources/layer_j_osm.py` (harden the existing layer; do not create a replacement)
- `apps/agent/sources/layer_l_wikidata.py` (new)
- `apps/agent/sources/layer_c_chambers.py`
- `apps/agent/sources/layer_d_secp.py`
- `apps/agent/sources/layer_b_fbr.py`
- `apps/agent/sources/waterfall.py` (only if needed to wire Wikidata/provenance)
- New offline test file(s) in `apps/agent/tests/`; do not edit existing tests
- `docs/codex/TASK.md`

### Safety and verification

- No deletes/renames, existing test edits, new dependencies, key changes, schema
  changes, migrations, seeds, or live paid-provider calls.
- Wikidata uses CC0 attribution. OSM records an OpenStreetMap ODbL attribution
  note. SECP stays indicator-only and FBR stays imported-ATL-only; neither may
  claim live verification.
- Add mocked offline coverage for chamber filter/fact separation, complete
  provenance with retrieval time distinct from source record date, OSM
  filter/fact separation and OSM/Wikidata rate-limit/cache/attribution behavior,
  SECP indicator-only behavior,
  and FBR ATL import file-date behavior.
- Run full agent `pytest -q` and API `npx jest --runInBand`. Before marking Day 2
  done, provide the diff stat, full diff for Day 2 files, complete contents of
  new untracked files, and exact test output for Antigravity's post-code audit.

## Owner-approved Independent Sales Data Engine — Day 3

### Scope: Official-domain resolver + abstention

Resolve official-domain candidates only from a website explicitly supplied by
OSM, Wikidata, chamber, or registry source records. Do not generate domains or
slugs from company names. Score each candidate using a recorded signal breakdown:
company name in title, `og:site_name`, or Organization JSON-LD; exact registry
identifier; address/phone corroboration; and redirect-host stability. Reject
known directories, job boards, social networks, marketplaces, and other
non-company domains. Candidates below the confirmation threshold abstain as
`UNKNOWN` and remain review-required; preserve their scores and reasons in audit
metadata. A resolver `PASS` is a recommendation only and does not itself record
human approval. Use the existing scraper policy (robots, URL safety), rate
limiting, and organization-scoped cache. Common Crawl CDX is intentionally not
included in this slice.

### Allowed files

- `apps/agent/tools/domain_resolver.py` (new)
- `apps/agent/agents/a2_identity.py` (only for resolver integration)
- `apps/agent/bench/report.py` (only if needed to separate non-abstained precision and abstain rate)
- New offline test file(s) in `apps/agent/tests/`; do not edit existing tests
- `docs/codex/TASK.md`

### Safety and verification

- Candidates must be source-provided website URLs from OSM, Wikidata, chamber,
  or registry records. No name-derived URL, slug guessing, paid providers, live
  HTTP in tests, schema changes, migrations, seeds, dependencies, key changes,
  file deletes, or renames.
- Preserve candidate scores/reasons. Below-threshold candidates stay
  `UNKNOWN`/review-required and are never asserted as official. Human approval
  remains a separate decision.
- Add offline regressions for directory/marketplace rejection or abstention,
  weak-candidate abstention with reasons, strong multi-signal first-party PASS,
  no slug guessing without a source website, and zero paid-provider calls.
- Run full agent `pytest -q` and API `npx jest --runInBand`; report exact output,
  diff stat, Day 3 diff, and new untracked file contents for Antigravity audit.

## Owner-approved Independent Sales Data Engine — Day 4

### Scope: Evidence-first public contacts

Restrict contact research to the company's official website host and its
`/sitemap.xml`, `/contact`, `/about`, and `/team` routes. Follow same-host sitemap
entries only when they target contact/about/team routes. Keep robots.txt, crawl
policy, redirect-host, page/time budget, and per-host rate-limit enforcement.
Extract email and phone from visible text, `mailto:`/`tel:`, JSON-LD Person and
ContactPoint, plus person-name/title pairs that co-occur in one DOM card/block.
Each contact observation must have `source_url`, a verbatim `excerpt` from the
fetched page text or HTML, and fetch-time `observed_at`. Merge duplicate
field/value contacts while keeping all unique source URLs and excerpts. Existing
free email checks remain syntax and MX only; they cannot claim mailbox or
employment verification.

### Allowed files

- `apps/agent/tools/crawler.py`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tools/crawl_policy.py` (only if needed)
- `apps/agent/tools/email_verify.py` (only if needed to preserve the free contract)
- `apps/agent/sources/layer_g_website.py` (only for contact wiring)
- New offline test file(s) in `apps/agent/tests/`; do not edit existing tests
- `docs/codex/TASK.md`

### Safety and verification

- Do not edit existing tests, delete/rename files, add dependencies, change keys,
  run migrations/seeds, or make live paid-provider calls. Tests must use mocked
  pages and offline fetch functions.
- Official-site crawling must remain same-host, obey robots and crawl policy,
  and honor crawl budgets/rate limits. No contact without verifiable provenance.
- Do not pair a name and title from separate DOM blocks. Duplicate contacts must
  retain every distinct source URL and excerpt.
- Add offline regressions for verbatim provenance on every contact, zero
  unsourced contacts, separated name/title blocks, duplicate merging, sitemap
  and contact/about/team same-host paths with robots/policy behavior, and zero
  paid-provider calls.
- Run full agent `pytest -q` and API `npx jest --runInBand`; report exact output,
  Day 4 diff stat/diff, and new untracked test file contents for Antigravity audit.

## Owner-approved Independent Sales Data Engine — Day 5

### Scope: Freshness + throughput

Add source and claim TTL metadata, HTTP validator revalidation (`ETag` and
`Last-Modified`), content hashes, bounded per-host concurrency, retry/backoff
for `429` (respect `Retry-After`) and transient `5xx`, and a per-source circuit
breaker whose `TRIPPED` / `OPEN` state remains visible in evidence. A `304`
reuses the cached body and hash, advances retrieval/validation timestamps, and
does not rewrite `source_record_date`. Claims past their TTL must be explicitly
`STALE` and cannot satisfy eligibility. Preserve org-scoped cache boundaries
where data is tenant-dependent, as well as crawl policy, robots, and provider
policy. No paid provider calls.

### Allowed files

- `apps/agent/tools/cache_manager.py`
- `apps/agent/tools/rate_limiter.py`
- `apps/agent/tools/scraper.py`
- `apps/agent/tools/crawler.py` (only if needed for per-host concurrency or
  conditional GET wiring)
- `apps/agent/tools/claims.py` or `apps/agent/tools/eligibility.py` (only if
  needed for visible stale status and eligibility exclusion)
- New offline test file(s) in `apps/agent/tests/`; do not edit existing tests
- `docs/codex/TASK.md`

### Safety and verification

- Do not edit existing tests, delete/rename files, add dependencies, touch keys,
  run migrations/seeds, or make paid/live provider calls.
- Add offline tests proving conditional validators and 304 body/hash/date
  preservation, source/claim TTL expiry and stale eligibility exclusion,
  per-host concurrency bounds, `429`/`5xx` retry behavior, visible circuit
  breaker trip/open/recovery, and zero paid-provider calls.
- Before Antigravity post-code audit, provide diff stat, full diff for Day 5
  files, new untracked test file contents, and exact agent `pytest -q` and API
  `npx jest --runInBand` outputs.

## Owner-approved Independent Sales Data Engine — Day 6

### Scope: Gemini final evidence validator + fail-closed quota

Add a dedicated `validate_evidence(claims, ...)` path that can use Gemini only
for final evidence review. It must not fall back to Anthropic, OpenAI, Groq,
Ollama, or any other provider; it must not use web search grounding, discovery,
or enrichment prompts. Gemini receives only each claim's quoted excerpt and
bounded context from its attributed source, and returns strict JSON mapping
each `claim_id` to `SUPPORTED`, `UNSUPPORTED`, or `UNCLEAR`.

Before each Gemini request, enforce a persistent UTC-day quota counter and an
RPM guard immediately at the call boundary. Default daily cap and RPM remain
zero. Disabled cap/RPM, exhausted quota, or unavailable/unreadable/unwritable
quota storage fails closed with zero model calls, visible `BLOCKED` /
`QUOTA_UNAVAILABLE` run-ledger evidence, and `PENDING_VALIDATION` results.
Deterministic quote, tenant, provenance, content-hash, and freshness checks
remain final authority; model verdicts cannot override them. Do not change
legacy lead scoring or status.

### Allowed files

- `apps/agent/tools/llm.py`
- `apps/agent/tools/provider_policy.py` (only for the dedicated validator
  capability; generic LLM calls remain blocked)
- `apps/agent/tools/claims.py` or `apps/agent/tools/evidence_shadow.py` (only
  for validator wiring; legacy scoring and status remain unchanged)
- New offline test file(s) in `apps/agent/tests/`; do not edit existing tests
- `docs/codex/TASK.md`

### Safety and verification

- Do not edit existing tests, delete/rename files, add dependencies, touch
  keys, run migrations/seeds, or make live Gemini/provider calls.
- Keep `GEMINI_DAILY_CALL_CAP=0` and `GEMINI_RPM=0` as defaults. Never use a
  fallback provider for final evidence validation. Generic
  `LLMClient.agenerate("gemini")` stays blocked.
- Add offline tests for cap zero, cap exhaustion at N+1, unavailable quota
  storage, deterministic quote/provenance rejection despite a SUPPORTED model
  proposal, UNCLEAR remaining pending, zero fallback calls, and generic Gemini
  generation remaining blocked.
- Before Antigravity post-code audit, provide diff stat, full diff for Day 6
  files, new untracked test contents, and exact agent `pytest -q` plus API
  `npx jest --runInBand` outputs.

## Owner-approved Independent Sales Data Engine — Day 7

### Scope: Frozen benchmark rerun + final KPI report and release gate

Extend the offline benchmark to calculate and compare against the Day 1 baseline:
discovery recall/coverage, non-abstained official-domain precision and abstention
rate separately, source-backed contact yield and unsourced-contact rate, claim
freshness within 30 days and median age, per-company p50/p95 latency and batch
time, paid-provider calls, Gemini calls/cap, source errors, HTTP 429s,
robots-denied and blocked counts. Add an explicit 2-percentage-point regression
gate (`PASS`, `FAIL`, or `UNVERIFIED`).

If the seed or gold files have no human-labeled rows or the run has no frozen
result rows, do not infer performance: report unavailable KPIs and the gate as
`UNVERIFIED`. State that the owner must provide a human-labeled 150-company
Karachi FMCG gold set. Synthetic examples belong only in in-memory test fixtures.

### Allowed files

- `apps/agent/bench/report.py`
- `apps/agent/bench/run_bench.py`
- `apps/agent/bench/runs/*.json`
- `apps/agent/bench/reports/*.md`
- New offline test file(s) in `apps/agent/tests/`; do not edit existing tests
- `docs/codex/TASK.md`

### Safety and verification

- Do not edit existing tests, delete/rename files, add dependencies, touch keys,
  run migrations/seeds, or make live provider calls.
- Add offline tests for empty labels, exact KPI calculations from synthetic
  in-memory rows, unsourced contacts, freshness, latency quantiles, paid-call
  failure, and >2 percentage-point regression detection.
- Run `python -m bench.run_bench --variant day7`, full agent `pytest -q`, API
  `npx jest --runInBand`, and `git diff --check`.
- Before Antigravity final audit, provide diff stat, Day 7 diff, new files, the
  generated Day 7 Markdown report, and exact agent/API test outputs.

## Owner-approved Follow-On Slice — Wire Gemini evidence validation into A8

### Allowed files

- `apps/agent/agents/a8_scorer.py` (call the validator only in final scoring)
- `apps/agent/orchestrator/nodes.py` (only if needed to pass org ID, source
  documents, or the validator client into the final stage)
- `apps/agent/tools/evidence_shadow.py` (only if needed to add validator output
  without dropping existing deterministic shadow fields)
- New offline tests only: `apps/agent/tests/test_campaign_gemini_validation.py`
- `docs/codex/TASK.md`

### Binding behavior

- Invoke `tools.claims.validate_evidence(...)` only in the final A8 scoring
  stage. Instantiate `LLMClient(provider="gemini")`; do not use fallback
  providers, web grounding, discovery prompts, or generic LLM extraction here.
- Add the validator outcome to `metadata.evidenceShadow.geminiValidation`,
  including top-level status/reason and per-claim verdict,
  `validation_status`, acceptance, and reason. Keep the original deterministic
  decision, claims, sources, and issues intact.
- This is audit-only: never mutate claims or change legacy score, category,
  status, or review reasons. Deterministic tenant, quote, content-hash,
  provenance, and freshness checks remain final authority.
- Missing or malformed source documents stay pending and never reach Gemini.
  Cap/RPM disabled, exhausted quota, or unavailable quota storage must fail
  closed, remain visible in the provider ledger and shadow payload, and never
  crash or block legacy scoring. Keep default Gemini caps at zero.

### Safety and verification

- Do not edit existing tests, delete/rename files, add dependencies, touch keys,
  run migrations/seeds, or make live Gemini/provider calls.
- Add offline integration tests for A8 cap-zero behavior, mocked Gemini
  SUPPORTED/UNSUPPORTED/UNCLEAR verdicts, corrupt/stale/foreign-tenant claims,
  quota exhaustion/store failure, unchanged legacy fields, and zero paid or
  fallback calls.
- Run agent `pytest -q`, API `npx jest --runInBand`, and `git diff --check`.
- Before Antigravity post-code audit, provide diff stat/diff for changed files,
  the complete new test file, and exact command outputs.

## Owner-approved Follow-On Slice — Wire OSM and Wikidata into campaigns

### Scope

- Add explicit campaign UI/API opt-ins for the free OSM and Wikidata discovery
  sources. Keep both disabled by default to preserve existing campaign behavior.
- Normalize campaign flags server-side; only literal `true` opts a source in.
- Provision org-scoped SourceConfig rows when a campaign explicitly opts in and
  the tenant has no row yet. Preserve any existing tenant disable, permission,
  incident, kill-switch, retry-after, or circuit state; a blocked source must
  produce a visible campaign dispatch warning and make no agent/provider call.
- Extend the fail-closed unavailable-registry representation to include these
  optional public sources without changing the legacy A-I connector registry.
- Keep provider policy, paid-provider allowlist, Gemini quota defaults, and
  source implementations unchanged. No database schema change or seed run.

### Allowed files

- `docs/codex/TASK.md`
- `apps/api/src/campaigns/campaigns.service.ts`
- `apps/api/src/campaigns/campaigns.service.spec.ts` (append new tests only)
- `apps/agent/tools/source_guard.py`
- `apps/agent/sources/waterfall.py` (only to activate opted-in public sources)
- New offline tests: `apps/agent/tests/test_campaign_public_source_wiring.py`
- `apps/web/app/(dashboard)/campaigns/page.tsx`

### Safety and verification

- Do not edit existing test bodies, delete/rename files, add dependencies, touch
  keys, run migrations/seeds, or call paid providers/Gemini.
- Tests must mock the HTTP/network boundary and assert opt-in behavior,
  tenant-scoped provisioning, legacy default behavior, and fail-closed blocking
  for unavailable/disabled/kill-switched sources.
- Run agent `pytest -q`, API `npx jest --runInBand`, web `pnpm typecheck`,
  web `pnpm build`, and `git diff --check`.
- Report exact outputs, changed files, diff stat, and unverified live behavior.

## Owner-approved slice — Enforce global free-only provider lock

**Status: PRE-CODE PASS — Antigravity, 2026-12-12. Implementation is authorized; do not close this slice until post-code audit PASS.**

### Scope

- Enforce the owner's free-only rule for every known paid provider, regardless
  of `PAID_PROVIDER_ALLOWLIST`: Serper, Tavily, Brave, Google Places, Apollo,
  Prospeo, CUFinder, Hunter, ZeroBounce, Anthropic, OpenAI, and
  `fallback_openai_compat` must never make a paid HTTP/model call.
- Enforce `FREE_ONLY_LOCKDOWN = True` in the production provider policy. The
  lock must not be disableable through environment variables, application
  config, campaign input, tenant rows, or provider allowlists. The test harness
  may opt legacy mocked adapter tests out through `conftest.py` only; production
  call paths must never inherit that test override.
- Keep Gemini available only for the dedicated final evidence validator under
  its existing daily-cap and RPM checks. Generic Gemini generation stays
  blocked, with current zero defaults unchanged.
- Strip both `enableGooglePlaces` and `enable_google_places` from API-accepted
  campaign config and remove `K` from client-supplied `sourceLayers` before
  storing or dispatching the config.
- Prevent `SourceWaterfall.discover_companies()` from selecting Google Places
  from either query flags or tenant source rows. Direct source calls and every
  other paid call site must fail closed at the shared provider-policy gate,
  regardless of configured key, campaign config, tenant row, or allowlist.
- Record visible `BLOCKED`/`DISABLED_BY_POLICY` evidence with a stable
  free-only reason; never turn a blocked provider into a silent empty result.
- Keep all configured keys untouched. Do not change Gemini's final-validator
  quota behavior or OSM/Wikidata source behavior.

### Allowed files

- `docs/codex/TASK.md`
- `apps/agent/config.py` (only if needed; no environment-variable opt-out)
- `apps/agent/tools/provider_policy.py`
- `apps/agent/tests/conftest.py` (test-harness compatibility override only)
- `apps/api/src/campaigns/campaigns.service.ts`
- `apps/api/src/campaigns/campaigns.service.spec.ts` (append tests only)
- `apps/agent/sources/layer_k_places.py`
- `apps/agent/sources/waterfall.py` (only to prohibit campaign selection of K)
- New offline tests: `apps/agent/tests/test_free_only_provider_lockdown.py`

### Safety and verification

- Do not edit existing tests, delete/rename files, add dependencies, change or
  print keys, run migrations/seeds, or make live paid-provider calls.
- Offline tests must set dummy keys and explicitly allowlist every known paid
  provider, then prove all direct source/campaign/model paths make zero paid
  HTTP or model calls while recording visible blocked status. Include provider
  ledger checks and ensure blocks happen before paid cache/rate-limit work.
  While lockdown is on, `is_allowed()` must also deny paid providers so
  callers cannot enter a cache/rate-limit path before the call-boundary guard.
- Extend the existing `_isolate_from_local_config` autouse fixture in
  `conftest.py` with a `request` dependency. Set
  the provider-policy lockdown override to `False` only for test nodes outside
  `test_free_only_provider_lockdown.py`; do not change the allowlist. This
  preserves existing mocked adapter tests without editing their bodies and
  keeps the override out of production code.
- The exempt `test_free_only_provider_lockdown.py` must assert the config model
  default or provider-policy constant is `FREE_ONLY_LOCKDOWN=True`, explicitly
  force lockdown on, set dummy keys plus all 12 paid providers in the allowlist,
  and prove zero HTTP/model calls and zero paid cache/rate-limit work with
  visible `BLOCKED` evidence.
- API tests must prove camelCase/snake_case opt-ins and client-supplied layer K
  are stripped before persistence/dispatch, without provisioning a K source row.
- Preserve the existing OSM/Wikidata opt-in behavior and tenant safety.
- Verify the Gemini final validator remains usable only when its mocked cap/RPM
  allow it, and generic Gemini generation remains blocked.
- Run agent `pytest -q`, API `npx jest --runInBand`, web `pnpm typecheck`,
  web `pnpm build`, and `git diff --check` after implementation.
- After PRE-CODE PASS and implementation, provide exact diffs and command
  outputs for Antigravity post-code audit. Until that PASS, do not mark this
  slice complete.

### Antigravity pre-code review checklist

Return `PRE-CODE PASS` only if the proposed diff boundary can guarantee all of
the following; otherwise return `PRE-CODE FAIL` with exact file/line findings:

1. Every known paid provider remains blocked even when its dummy key and name
   are explicitly present in `PAID_PROVIDER_ALLOWLIST`.
2. Gemini remains usable only through `final_evidence_validation` when both
   quota controls allow it; generic generation and every non-Gemini LLM remain
   blocked.
3. API flags, legacy campaign config, active tenant rows, or direct source
   calls cannot activate Google Places; no key is removed or printed.
4. Provider blocks are visible in the run ledger, and tests prove zero paid
   HTTP/model calls before paid cache or rate-limit work.
5. Existing tests remain unedited and keep their legacy mocked behavior only
   through the test-harness override; the new lockdown test is exempt and tests
   the production default with all 12 providers allowlisted. The new offline
   tests cover paid call sites, API normalization, campaign selection, Gemini
   boundaries, and legacy OSM/Wikidata behavior.

The reviewer must not treat the source-code plan itself as proof; verify each
condition against the current call sites and named offline test design.

### Codex implementation report — 2026-12-12

**Status: IMPLEMENTED AND VERIFIED; Antigravity post-code audit PASS pending.**

#### Slice files

- `apps/agent/tools/provider_policy.py`
- `apps/agent/tests/conftest.py`
- `apps/agent/tests/test_free_only_provider_lockdown.py` (new)
- `apps/agent/sources/layer_k_places.py`
- `apps/agent/sources/waterfall.py`
- `apps/api/src/campaigns/campaigns.service.ts`
- `apps/api/src/campaigns/campaigns.service.spec.ts` (tests appended)
- `docs/codex/TASK.md`

#### Scoped diff summary

- Provider policy has a non-environment-configurable `FREE_ONLY_LOCKDOWN = True`;
  both `is_allowed()` and `guard()` deny every known paid provider and record
  `BLOCKED` with `disabled_by_free_only_policy`.
- The pytest harness opts legacy mocked tests out through a request-scoped
  monkeypatch, excluding the new production-default lockdown test.
- Direct Google Places calls are blocked before API-key lookup. The waterfall
  records a block for attempted Google Places selection and never queues K from
  request flags or tenant source rows.
- Campaign creation removes Google Places opt-in fields and source layer K.
  Dispatch also sanitizes persisted legacy campaign config before forwarding it.
- Offline coverage verifies zero paid HTTP/model calls, cache reads, or rate
  limiter use for all 12 paid providers; Gemini's capped final validator remains
  callable while generic Gemini generation stays blocked; API create/resume
  strips Google Places fields and does not provision a K row.

#### Verification output

- Agent `pytest -q`: `350 passed, 1 warning in 61.07s (0:01:01)`; exit code `0`.
  The warning is pytest being unable to write its cache under `.pytest_cache`.
- API `npx jest --runInBand`: `Test Suites: 19 passed, 19 total`; `Tests: 113
  passed, 113 total`; exit code `0`.
- Web `pnpm typecheck`: `tsc --noEmit`; exit code `0`.
- Web `pnpm build`: sandbox attempt failed at worker spawn with `EPERM`; elevated
  retry completed with `Compiled successfully` and `Generating static pages
  (25/25)`, exit code `0`. React Hook lint warnings were reported.
- `git diff --check`: exit code `0`; Git reported LF/CRLF conversion warnings.
- No live paid provider or Gemini calls, key edits, dependencies, migrations, or
  seed runs were made.

## Slice 60 — Owner-bounded real free-only campaign run

**Status: OWNER-APPROVED TO RUN (2026-12-12); evidence and UI/DB verification required.**

Run exactly one small real campaign against the already-clean local database:
Karachi FMCG, `limit=10`, OSM and Wikidata enabled, with the global
`FREE_ONLY_LOCKDOWN=True` policy unchanged. Use an existing authenticated owner
organization only. This is an operational verification slice; no product-code
changes are expected.

### Hard boundaries

- Never modify or delete `User`, `Organization`, `SavedIcp`, `SourceConfig`, or
  `ServiceConfig` rows. Do not create an ICP or provider configuration as part
  of this run.
- Do not run migrations, seeds, resets, deletes, or destructive git commands.
- Keep all keys untouched and private. Paid providers and Gemini must make zero
  calls; any blocked provider status must remain visible in the ledger.
- Only one campaign may be created. Do not retry by creating a second campaign.
- Do not fabricate companies, domains, contacts, decision makers, or facts.

### Required evidence

- Pre/post read-only counts and identifiers for protected configuration tables;
  campaign, company, lead, decision-maker, domain-review, contact, and MX
  outcomes for the single run.
- OSM/Wikidata source provenance, official-domain resolver `PASS` versus
  `UNKNOWN`/Review Queue decisions, and source URLs/excerpts for every contact.
- Free MX outcomes only (`LIKELY_VALID`, `INVALID`, or `UNVERIFIED`), never
  mailbox verification; A5 decision makers must be source-backed.
- Provider ledger proving zero paid-provider and zero Gemini calls, plus visible
  blocked/disabled statuses where attempted.
- UI proof of the campaign and resulting companies/leads/contacts, or an
  explicit blocker if no authenticated owner session is available.

### Allowed artifacts

- `docs/codex/TASK.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/60_real_free_campaign_run.md`
- Generated evidence under `proof/` or `apps/agent/bench/review/` only.

Run the existing agent and API test suites plus `git diff --check` before closing
the operational slice. Do not claim end-to-end completion without actual DB and
UI evidence.

Antigravity must independently inspect the current working-tree diffs and the
new offline test file before returning post-code `PASS` or exact blocking
findings. This report is evidence of the local checks, not the independent
review verdict.

## Owner-approved continuous follow-on backlog — 2026-12-12

Owner instruction authorizes safe slices to proceed continuously without
Antigravity PRE-CODE or POST-CODE pauses. Keep each slice `PENDING_REVIEW` in
`docs/codex/approvals/INDEX.md`; do not claim an independent audit PASS unless
Antigravity provides it. Apply the hard safety boundaries in the owner request.

### Slice 1 — Transient A3 to A8 source-document forwarding

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/claims.py`
- `apps/agent/sources/layer_g_website.py`
- `apps/agent/models/company.py` (PrivateAttr carrier only; never serialized)
- `apps/agent/agents/a3_research.py`
- `apps/agent/agents/a8_scorer.py`
- `apps/agent/orchestrator/state.py`
- `apps/agent/orchestrator/nodes.py` (clear transient source text after A8 and on early/failure returns)
- `apps/agent/tests/test_transient_a3_a8_sources.py` (new offline tests only)

Forward complete source documents in memory from A3 website research/contact
research to A8. Do not persist page text in company raw data, database fields,
cache payloads, progress events, or evidenceShadow. A8 must continue to rely on
the existing deterministic tenant/company/hash/quote/provenance/freshness checks
before Gemini. Keep all paid providers and live Gemini calls blocked; mock the
Gemini response and quota in tests. Cover multi-page source URLs and source text
over 2000 characters, including a quote beyond the old 2000-character sample.
Prove transient text is absent from serialized enriched companies and A8 output.

Run full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check` before continuing.

### Slice 2 — Free-only campaign graph integration fixture

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tests/test_free_only_campaign_graph.py` (new offline tests only)
- Production files only if the fixture exposes a concrete wiring defect; if
  needed, append the exact file and bounded reason here before editing it.

Build an offline graph fixture for OSM and Wikidata candidates through A2 domain
resolution, A3 fit/contact evidence, A5/A7 free MX handling, and A8 shadow
validation. Mock HTTP, quota, database, and provider boundaries. Assert zero paid
calls, zero live Gemini calls, zero unsourced contacts, explicit source
provenance, and visible blocked/error states. Do not fabricate company records;
use only synthetic in-memory test fixtures. Run full agent `pytest -q`, API
`npx jest --runInBand`, and `git diff --check` before continuing.

### Slice 3 — Offline frozen-cohort benchmark input

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/run_bench.py`
- `apps/agent/bench/report.py`
- New offline tests in `apps/agent/tests/test_bench_frozen_cohort.py`

Allow the benchmark runner to accept a supplied frozen CSV/JSON cohort offline
and emit the Day 7 KPI comparison. Empty or unlabelled input must remain
`UNVERIFIED`; never create or alter human labels in `bench/seeds.csv` or
`bench/gold.csv`. Tests use only in-memory rows. Run full agent `pytest -q`, API
`npx jest --runInBand`, and `git diff --check`.

### Slice 4 — Preserve official-domain Review Queue payload

The live free-source pilot exposed a narrow wiring gap: A2 builds an
org-scoped `domain_review_queue` for source-provided website candidates, but
its node return currently exposes only `stage_results`. Preserve the full
structured queue in the top-level graph state so Review Queue and later audit
stages can consume it. Unconfirmed domains must remain `PENDING_REVIEW` or
`UNKNOWN` and must not be crawled or promoted.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/agents/a2_identity.py`
- `apps/agent/orchestrator/state.py`
- New offline test: `apps/agent/tests/test_domain_review_queue_state.py`

Add an offline regression with a mocked resolver proving the queue is returned
with company/source URL, candidate scores, reasons, and `PENDING_REVIEW`, while
the candidate website/domain remains cleared for a non-PASS result. Do not edit
existing tests, add dependencies, touch keys, call live providers, or write the
database. Run full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check` after the slice.

### Slice 5 — Surface domain reviews in the existing Review Queue

Expose the structured A2 domain-review records through the existing tenant-
scoped `GET /leads/review-queue` response and Review Queue screen. Read only
the latest completed/failed `AgentJob.stageResults.identity_resolve` metadata;
do not add a schema or copy page text. Include campaign/job context, company
name, source URL, candidate scores, reasons, status, and `PENDING_REVIEW`.
Never include unconfirmed domains in sales leads, and never allow a sales rep
to approve or promote a domain through this read-only slice.

Allowed files:

- `docs/codex/TASK.md`
- `apps/api/src/leads/leads.service.ts`
- `apps/api/src/leads/leads.review.spec.ts` (append tests only)
- `apps/web/lib/api.ts`
- `apps/web/lib/types.ts`
- `apps/web/app/(dashboard)/review-queue/page.tsx`

Keep strict `orgId` scoping on AgentJob reads. If a legacy test double lacks
`agentJob.findMany`, preserve the existing lead/duplicate response without
editing that test. Add an API regression proving only the current tenant's
structured domain queue is returned and malformed metadata is ignored. Run
agent `pytest -q`, API `npx jest --runInBand`, web `pnpm typecheck`, web
`pnpm build`, and `git diff --check` after the slice.

### Slice 6 — Human domain approval with structured cross-reference evidence

Add a tenant-scoped reviewer action for a queued domain. The reviewer must
provide the company-site URL, a different cross-reference URL, the approved
domain, and a short note. The API may approve only a candidate domain already
present in that job's structured A2 queue, and the company site must be on that
domain. Store the approval metadata in the existing Company's
`sourcesLastChecked` JSON field
and emit an audit event; do not add a schema or create/fabricate leads or
contacts. Keep the company/domain available for the next explicit enrichment or
campaign run, and report any existing lead count without changing lead status.

Allowed files:

- `docs/codex/TASK.md`
- `apps/api/src/leads/leads.service.ts`
- `apps/api/src/leads/leads.controller.ts`
- `apps/api/src/leads/dto/lead.dto.ts`
- `apps/api/src/leads/leads.review.spec.ts` (append tests only)
- `apps/web/lib/api.ts`
- `apps/web/lib/types.ts`
- `apps/web/app/(dashboard)/review-queue/page.tsx`

Use strict `orgId` checks for AgentJob and Company reads/updates; restrict the
action to Super Admin, Sales Manager, and Researcher. Require a first-party
company-site URL plus a distinct cross-reference URL, preserve prior source
metadata,
and record reviewer/user, timestamp, source URLs, candidate domain, and note.
Reject invalid or non-candidate domains and malformed evidence without any DB
mutation. Add offline API regressions for success, tenant mismatch, invalid
candidate, and cross-reference validation. Run full agent `pytest -q`, API
`npx jest --runInBand`, web `pnpm typecheck`, web `pnpm build`, and
`git diff --check` after the slice.

### Slice 7 — Free OSM Overpass endpoint failover

The live free-source probe showed a repeatable public Overpass timeout. Add a
bounded, free-only endpoint failover so Layer J can retry the same read-only
query on the documented public `overpass.private.coffee` instance after the
primary `overpass-api.de` endpoint fails. Preserve the existing User-Agent,
per-host rate limit, ODbL attribution, cache keys, and visible source-error
ledger. If every endpoint fails, raise/surface the final error; never return a
fabricated or silent empty result.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_j_osm.py`
- New offline test: `apps/agent/tests/test_osm_failover.py`

Do not edit existing tests, add dependencies, touch keys, write the database,
or call paid/Gemini providers. Append offline regressions proving first-endpoint
failure followed by second-endpoint success preserves provenance and records the
failed endpoint, and that all-endpoint failure remains visible. Run full agent
`pytest -q`, API `npx jest --runInBand`, and `git diff --check` after the slice.

### Slice 8 — Website preview contact excerpt hard gate

The bounded live official-domain crawl exposed a provenance gap in the internal
website preview: contact rows were copied from legacy page claims without an
`excerpt`, even though Day 4 requires every exported contact to be source-backed.
Make the preview consume the evidence-first contact extractor, retain only email
and phone observations with a non-empty verbatim excerpt, and preserve
tenant-free read-only behavior and duplicate source URL aggregation.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/main.py`
- New offline test: `apps/agent/tests/test_preview_contact_evidence.py`

Do not edit existing tests, add dependencies, touch keys, write the database,
or call paid/Gemini providers. Append offline regressions proving that preview
contacts always include `source_url`, `excerpt`, and `observed_at`, that an
unsupported/unsourced legacy claim is dropped, and that duplicate values merge
their source URLs. Run full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check` after the slice.

### Slice 9 — Grounded direct corporate-status extraction

The real Millac Foods first-party About page contains the direct self-predicate
`We are an ISO ... Certified Company`, but the current page extractor does not
record this explicit corporate status. Add only a conservative
`entity_type=Company` claim for direct first-party `we/our company/our
business/the company is/are ... Company` statements. The exact sentence must
be the excerpt; relation, negation, and future/third-party wording must be
rejected. Do not loosen operation or business-type extraction and do not make
entity status alone satisfy E1.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- New offline test: `apps/agent/tests/test_company_status_extraction.py`

Do not edit existing tests, add dependencies, touch keys, write the database,
or call paid/Gemini providers. Add offline regressions for a positive direct
company-status sentence, relation/third-party negatives, negation/future
negatives, and the invariant that an entity claim alone does not create an
operation claim. Run full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check` after the slice.

### Slice 10 — HQ versus operating-city attribution

The real Millac Foods pages exposed a false city conflict: `Head Office ...
Karachi` and `Located ... Lahore` were both emitted as `company.city`. Preserve
the single-valued HQ field and classify a standalone `located ... <city>` site
statement as `company.operating_city`; explicit head-office, headquarters,
registered-office, address, regional-office, branch, depot, warehouse, and
factory markers retain their existing semantics. E3 must be able to match the
ICP against either conflict-free HQ city or operating city without weakening
single-valued HQ conflict detection.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tools/eligibility.py` (only if needed; existing multi-value logic
  must remain intact)
- New offline test: `apps/agent/tests/test_hq_operating_city.py`

Do not edit existing tests, add dependencies, touch keys, write the database,
or call paid/Gemini providers. Add regressions for Karachi HQ plus Lahore
operating site, a head-office location staying `company.city`, E3 matching the
operating city, and contradictory HQ cities remaining `UNKNOWN`. Run full agent
`pytest -q`, API `npx jest --runInBand`, and `git diff --check` after the slice.

### Slice 11 — Source-backed human-review cohort exporter

The benchmark still needs a human-labeled Karachi FMCG cohort. Add a local,
offline exporter that turns already-fetched free-source candidate records into
a review queue without assigning labels, inventing facts, guessing domains, or
modifying `bench/seeds.csv` / `bench/gold.csv`.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/review_cohort.py` (new)
- `apps/agent/tests/test_review_cohort.py` (new offline tests only)

The exporter must accept JSON candidate rows from approved public sources
(`LAYER_J_OSM`, `LAYER_L_WIKIDATA`, `LAYER_C_CHAMBERS`, `LAYER_B_REGISTRIES`,
`LAYER_D_SECP`), require a source URL and any supplied website URL to be
explicitly present in the input, normalize/dedupe by source URL plus domain,
preserve source/provenance fields including `retrieved_at` and
`source_record_date`, and emit `PENDING_HUMAN_REVIEW` rows with blank label
fields. It must reject unsupported sources, missing source URLs, malformed
provenance, and guessed/sluggified domains visibly. A deterministic limit must
be supported for preparing a 150-company cohort. The CLI must write only an
explicit caller-provided review output path; it must never default to or write
the benchmark seed/gold files. Tests remain fully offline and use only
in-memory fixtures. Run full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check` after the slice.

### Slice 12 — ICP-aware Wikidata industry filtering

Wikidata discovery currently filters by country only, which wastes the free
source budget on unrelated industries. Add an optional, deterministic industry
filter driven by the campaign's explicit `industry` / `industries` terms. The
filter must affect only the Wikidata SPARQL candidate query; it must never turn
the requested terms into observed company facts.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_l_wikidata.py`
- `apps/agent/tests/test_public_source_provenance.py` (append tests only)

Keep the existing country-only behavior unchanged when no industry terms are
provided. Use safe SPARQL literals (no string interpolation of raw query
syntax), include normalized terms in the org-scoped cache key, preserve CC0
provenance, and keep all paid/Gemini providers blocked. Add offline mocked-HTTP
tests proving the industry filter is present only when requested and that
different term sets cannot share a cache entry. Run full agent `pytest -q`, API
`npx jest --runInBand`, and `git diff --check` after the slice.

### Slice 16 — Generic event-heading contact guard

The live free-only FMCG pilot exposed a false decision-maker observation: a
generic event heading (`International Women’s Day`) was paired with the word
`Founder` inside one DOM block. Harden the evidence-first contact extractor so
generic event/award/conference/day headings are never emitted as `person`
contacts, while real person-name plus title pairs remain supported.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tests/test_contact_name_guard.py` (new offline tests only)

Do not edit existing tests, add dependencies, touch keys, write the database,
or call paid/Gemini providers. Add offline regressions for the observed event
heading rejection and a valid named decision-maker. Run full agent `pytest -q`,
API `npx jest --runInBand`, and `git diff --check` after the slice.

### Slice 40 — Website claim excerpt hard gate

The real four-site pilot showed that `website_claims` can retain metadata/link
proposals with an empty excerpt even though the evidence-first `evidence_claims`
path later rejects them. Make the public raw website-claim payload evidence-safe:
retain only claims whose exact `passage`/`excerpt` is present in the fetched page
text or raw HTML, and record a field-level issue for rejected proposals. Do not
change source-backed contact extraction or invent replacement excerpts.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_g_website.py`
- `apps/agent/tests/test_grounded_website_claims.py` (new offline tests only)

Do not edit existing tests, add dependencies, touch keys, write the database,
or call paid/Gemini providers. Add offline regressions for empty-excerpt
rejection and exact visible-text excerpt retention. Run full agent `pytest -q`,
API `npx jest --runInBand`, and `git diff --check` after the slice.

### Slice 13 — Org-scoped OSM Asia endpoint failover

The bounded live probe verified that the OSM Wiki-listed Asia Overpass instance
`https://ovp.dresel.systems/api-as/interpreter` returns valid JSON, while the
current two production endpoints failed. Add this endpoint only to org-scoped
campaign failover; preserve the existing two-endpoint behavior for unscoped
legacy/direct calls so existing tests and callers remain compatible.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_j_osm.py`
- `apps/agent/tests/test_osm_failover.py` (append tests only)

Keep the existing User-Agent, ODbL attribution, rate limits, cache keys, and
visible endpoint error/provenance records. The third endpoint must be tried
only when an explicit `org_id` or `enable_extended_overpass_failover=True` is
present. Add an offline mocked-HTTP regression proving two failures followed by
Asia-endpoint success preserves the failed endpoint evidence and returns the
source-backed rows. Do not add dependencies, edit existing tests, call paid or
Gemini providers, or write the database. Run full agent `pytest -q`, API
`npx jest --runInBand`, and `git diff --check` after the slice.

### Slice 14 — Human-review packet round-trip

The source-backed review exporter emits a JSON packet with blank label fields,
but the CLI must also convert that packet into a reviewer-friendly CSV without
re-validating it as raw source candidates. Add a safe round-trip path that
accepts only the exporter's `PENDING_HUMAN_REVIEW` envelope, preserves the
complete output schema, rejects any pre-filled label or non-pending status, and
keeps the explicit output-path guard against `seeds.csv` and `gold.csv`.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/review_cohort.py`
- `apps/agent/tests/test_review_cohort.py` (append tests only)

Do not edit existing tests, add dependencies, touch keys, write the database,
assign official-domain labels, or call paid/Gemini providers. Add offline
regressions for JSON-packet-to-CSV conversion, blank-label preservation, and
visible rejection of tampered labels/status. Run full agent `pytest -q`, API
`npx jest --runInBand`, and `git diff --check` after the slice.

### Slice 15 — Reviewed-packet benchmark adapter

The human-review CSV intentionally uses `domain` plus
`official_domain_confirmed`, while the frozen benchmark gold contract uses
`expected_domain`. Add a read-only adapter in the benchmark runner so a
reviewed packet can be supplied directly as `--gold`: map `domain` to
`expected_domain` only when the human label is explicitly true, preserve
explicit benchmark fields unchanged, and leave unknown/false labels without an
expected domain. Never write `bench/gold.csv`, assign labels, or infer an
official domain from a blank/false label.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/run_bench.py`
- `apps/agent/tests/test_review_gold_adapter.py` (new offline tests only)

Do not edit existing tests, add dependencies, touch keys, write the database,
or call paid/Gemini providers. Add offline tests for explicit-true mapping,
false/blank abstention, and preservation of an already normalized gold row.
Run full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check` after the slice.

### Slice 16 — Owner-confirmed Karachi FMCG ICP v2 measured rerun

Use the owner-confirmed, versioned ICP artifact at
`apps/agent/bench/review/2026-12-12_karachi_fmcg_icp_v2.json`. Match only
explicit company-page evidence; do not infer company facts from search filters,
brand names, or product categories. Rerun the contact-independent fit gate for
the four owner-supplied FMCG sites, allow post-gate contact extraction only for
`PASS` companies, and feed the frozen output to the benchmark runner. Keep
official-domain status `UNKNOWN` until human review evidence approves it.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/review/2026-12-12_karachi_fmcg_icp_v2.json`
- `apps/agent/bench/review/run_icp_v2.py`
- `apps/agent/bench/review/2026-12-12_fmcg_v2_campaign_results.json`
- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot_v2.json`
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot_v2.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/43_karachi_fmcg_icp_v2_rerun.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or synthetic
labels are allowed. Run full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check` before closing this slice.

### Slice 17 — Explicit third-person FMCG company statements

Extend deterministic website claim extraction only for exact visible-text
statements from an attributed company subject or first-party `we/our` subject.
Support the owner-confirmed terms `tea`, `spices`, `beverages`, `food`,
`biscuits`, `confectionery`, `consumer goods`, `FMCG`, `manufacturing`,
`distribution`, `packaging`, `exports`, `production`, and `wholesale`, plus
direct `manufacturer`, `distributor`, and `exporter` predicates. Every claim
must retain its exact sentence excerpt; negated, future, historical, customer,
partner, hiring, and unrelated third-party sentences remain rejected. Do not
infer business type from a product, brand, passive mention, or page filter.

Also record the four-site inspection evidence for Fusion/National/Shan/Tapal,
including status/outcome and text availability, and rerun the v2 fit gate and
post-gate contacts without bypassing robots or WAF blocks.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tests/test_explicit_fmcg_statements.py` (new offline tests only)
- `apps/agent/bench/review/2026-12-12_fmcg_v2_page_inspection.json`
- `apps/agent/bench/review/2026-12-12_fmcg_v2_campaign_results.json`
- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot_v2.json` (generated output)
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot_v2.md` (generated output)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/44_explicit_fmcg_statements.md`


### Slice 19 — Karachi FMCG ICP v3 and noun-form matching

Add deterministic simple singular/plural matching for ICP industry and
operation terms (`beverage`/`beverages`, `spice`/`spices`,
`biscuit`/`biscuits`, `export`/`exports`, and equivalent safe single-word
nouns). This changes only term comparison; claim excerpts, values, basis,
provenance, and verification remain verbatim and untouched.

Create owner-confirmed ICP v3 with `business_types: []` because operational
terms directly verify operational fit. Keep the parked
`www.nationalfoods.com` record honest and separately test the live
`https://www.nfoods.com/` candidate. Rerun the v3 fit gate for Fusion,
National (parked), Shan, Tapal, and nfoods; only `PASS` rows may enter website
contacts, A5 Decision Makers, and A7 free syntax+MX verification. Paid
providers and Gemini remain disabled.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/tools/eligibility.py`
- `apps/agent/tests/test_icp_plural_matching.py` (new offline tests only)
- `apps/agent/bench/review/2026-12-12_karachi_fmcg_icp_v3.json`
- `apps/agent/bench/review/2026-12-12_fmcg_v3_page_inspection.json`
- `apps/agent/bench/review/run_icp_v3.py`
- `apps/agent/bench/review/2026-12-12_fmcg_v3_campaign_results.json`
- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot_v3.json` (generated output)
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot_v3.md` (generated output)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/46_karachi_fmcg_icp_v3_rerun.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run full agent `pytest -q`, API `npx jest --runInBand`,
and `git diff --check` before closing this slice.

## Slice 61 — Offline B2B FMCG discovery-quality repair

**Status: CONTINUOUS-MODE IMPLEMENTATION; no second live campaign permitted.**

The bounded real campaign exposed two quality defects: FMCG OSM queries can fill
the limit with B2C craft/shop listings, and the verified-only gate can treat an
OSM node URL as an official company domain while excluding Wikidata candidates
that carry an explicit first-party website. Repair only the deterministic
discovery gate; preserve the Slice 60 rows as evidence.

### Allowed files

- `docs/codex/TASK.md`
- `apps/agent/tools/lead_quality.py`
- `apps/agent/sources/layer_j_osm.py`
- `apps/agent/sources/layer_l_wikidata.py` (only if needed for explicit website
  eligibility or provenance; no query broadening without evidence)
- `apps/agent/agents/a1_discovery.py` (only to pass the verified-only context)
- `apps/agent/tests/test_b2b_fmcg_discovery_quality.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/61_b2b_fmcg_discovery_quality.md`

### Safety and evidence rules

- No live campaign rerun, DB writes, cleanup, migration, seed, key change, or
  paid/Gemini call. Existing tests must not be edited.
- In verified FMCG discovery, accept OSM only when its observed tags identify an
  industrial food/beverage/manufacturing/processing/factory, wholesale,
  distributor/distribution, or `shop=wholesale`/`man_made=works` record. Reject
  retail shops, generic craft/bakery/confectionery, restaurants, and unrelated
  industries before they consume the global limit.
- An OSM node URL is provenance, never an official company domain. Domainless but
  source-backed B2B rows may remain reviewable; do not fabricate a website.
- Wikidata may pass the deterministic discovery gate only when its explicit
  `P856` website is valid, its source/provenance is intact, and its observed
  reliability remains visible. No candidate may be approved as an official
  domain automatically.
- Add offline tests for B2C rejection, B2B OSM acceptance, OSM URL/domain
  separation, Wikidata website acceptance/rejection, and zero paid/Gemini calls.

Run agent `pytest -q`, API `npx jest --runInBand`, and `git diff --check`. Do not
claim the real campaign acceptance gate is repaired until a later owner-approved
live rerun confirms it.

## Slice 62 — Authenticated live UI audit of the single campaign

**Status: LIVE AUDIT COMPLETED; no UI write action performed.**

Use the owner-provided existing account only to inspect the already-created Slice
60 campaign through the local web UI routes and their authenticated API reads.
Do not create another campaign, approve domains, assign leads, enrich records,
or mutate any database row. If the computer-use runtime is unavailable, record
that limitation and retain the authenticated HTTP route/API evidence instead.

Allowed artifacts:

- `docs/codex/TASK.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/62_authenticated_live_ui_audit.md`

Record route status, API status (including 401/403 count), dashboard KPIs,
campaign/lead/review-queue counts, and any visible data-quality gaps. Never store
or print the supplied password.

### Slice 27 — Current Day 7 benchmark gate rerun

Re-run the existing offline Day 7 benchmark after the A7 company-email
verification wiring. Do not add synthetic companies, labels, campaign rows, or
gold data. Refresh only the generated Day 7 JSON/Markdown reports and record
the exact command/output in the approval register. The release gate must remain
`UNVERIFIED` when seeds and human gold are empty, while paid-provider and
Gemini call counts remain visibly zero.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/runs/2026-12-12_day7.json` (generated output)
- `apps/agent/bench/reports/2026-12-12_day7.md` (generated output)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/57_day7_benchmark_gate_rerun.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run `python -m bench.run_bench --variant day7`, full
agent `pytest -q`, API `npx jest --runInBand`, and `git diff --check` before
closing this slice.

### Slice 28 — Pilot crawl-coverage reporting key fix

The v3 free-only pilot stores crawler summaries under `website_crawl.pages_read`
but the runner reads `website_crawl.pages`, making real fetched-page counts
appear as zero even when source-backed claims and contacts exist. Add a small
reporting helper in the pilot runner that reads the authoritative
`pages_read` list and tolerates the legacy `pages` fallback. Add offline tests
for both shapes. Do not alter crawling, extraction, eligibility, or provider
behavior; do not fabricate page rows. Refresh only the generated v3 artifacts.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/review/run_icp_v3.py`
- `apps/agent/tests/test_v3_pilot_reporting.py` (new offline tests only)
- `apps/agent/bench/review/2026-12-12_fmcg_v3_campaign_results.json`
- `apps/agent/bench/review/2026-12-12_fmcg_v3_page_inspection.json`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/58_v3_pilot_reporting_key_fix.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run focused tests, full agent `pytest -q`, API
`npx jest --runInBand`, the same free-only v3 pilot, and `git diff --check`.

### Slice 29 — Consolidated release-readiness verification

Run the current full verification gates for the independently operated engine:
agent tests, API tests, web typecheck, web production build, and diff check.
Record the existing free-only pilot and benchmark status without changing code,
seed/gold files, labels, or keys. Existing lint/cache warnings remain visible;
they are not grounds to fabricate a pass or alter unrelated files.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/59_consolidated_release_readiness.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run agent `pytest -q`, API `npx jest --runInBand`, web
`pnpm typecheck`, web `pnpm build`, and `git diff --check` before closing this
verification slice.

### Slice 26 — Source-backed company-email MX verification

The free-only A7 stage currently verifies only `business_email` fields attached
to decision makers. Add a company-route verification pass for unique,
source-backed public website email contacts that are not already verified for a
decision maker. Keep the existing decision-maker result shape and duplicate
behavior unchanged. Only contacts carrying a first-party `source_url` and
verbatim `excerpts` may reach this pass; unsourced or placeholder values remain
excluded. Use the existing syntax+MX verifier with `allow_paid=False` whenever
`free_only` is enabled. Do not mutate ClaimRecord objects, lead status/score,
or any schema. Keep `LIKELY_VALID` distinct from mailbox ownership.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/agents/a7_verification.py`
- `apps/agent/tests/test_a7_company_email_verification.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/56_company_email_mx_verification.md`
- `apps/agent/bench/review/2026-12-12_fmcg_v3_campaign_results.json`
- `apps/agent/bench/review/2026-12-12_fmcg_v3_page_inspection.json`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run full agent `pytest -q`, API `npx jest --runInBand`,
and `git diff --check` before closing this slice.

### Slice 23 — Wikidata FMCG candidate domain-review evidence

Run the existing official-domain resolver against the five explicit Wikidata
websites from Slice 22. Save structured candidate scores, signal breakdowns,
source URLs, crawl outcomes, `review_required`, and `official_domain` values.
`PASS` here means resolver evidence is strong enough for the Review Queue only;
it must not be treated as a human approval or a persisted sales lead. Keep
robots/crawl policy, no-slug-guessing, org-scoped cache, and free-only rules.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/review/2026-12-12_wikidata_fmcg_domain_review.json`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/50_wikidata_fmcg_domain_review.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or code/test
changes are allowed in this operational slice. Record exact source errors and
run `git diff --check` before closing it.

### Slice 24 — Wikidata FMCG candidate first-party enrichment

Using only the five explicit Wikidata websites and the existing resolver
metadata, run the official-domain website crawler in free-only mode. Record
verbatim claims, source URLs, contact evidence, crawl outcomes, and the
owner-confirmed Karachi FMCG v3 fit decision. This is Review Queue evidence:
do not auto-approve domains or persist sales leads. Candidates without enough
company facts remain `NEEDS_EVIDENCE`; only an actual `PASS` may enter the
post-gate contact/A5/A7 path.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/review/2026-12-12_wikidata_fmcg_candidate_enrichment.json`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/51_wikidata_fmcg_candidate_enrichment.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or code/test
changes are allowed. Record exact source errors and run `git diff --check`.

### Slice 25 — First-party address-block city extraction

The fresh Shan Foods crawl contains an explicit first-party footer address,
`29, Sector 23, Korangi Industrial Area, Karachi, Pakistan`, but the city
extractor currently requires a `head office`/`address` marker and therefore
leaves E3 unknown. Add a conservative address-block pattern that emits
`company.city` only when a street/sector/plot/area-style address marker and the
explicit city occur in the same bounded excerpt, with no third-party or
negation context. Do not infer a city from a bare country, navigation, product
name, or search filter. Keep Fusion's missing operation evidence unknown.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tests/test_shan_address_city_extraction.py` (new offline tests only)
- `apps/agent/bench/review/2026-12-12_fmcg_v3_campaign_results.json`
- `apps/agent/bench/review/2026-12-12_fmcg_v3_page_inspection.json`
- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot_v3.json` (generated output)
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot_v3.md` (generated output)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/55_first_party_address_city_extraction.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run full agent `pytest -q`, API `npx jest --runInBand`,
and `git diff --check` before closing this slice.

### Slice 22 — Wikidata FMCG filter-before-limit query

Fix the Pakistan Wikidata SPARQL shape so an ICP industry clause is evaluated
before the candidate `LIMIT`. The current nested subquery limits all Pakistan
companies first, then applies the FMCG filter, which can return zero rows or
timeout even when matching source records exist. Preserve the explicit
country, company-type, official-website, CC0 provenance, rate limit, cache
scope, and visible error behavior. Do not turn Wikidata labels into website
facts; they remain discovery candidates pending domain review and first-party
crawl.

Add offline tests that inspect the generated query ordering and preserve the
optional-industry behavior when no filter is supplied. Run one bounded,
read-only Pakistan FMCG probe and save its rows/errors; never write the DB,
seed/gold labels, or call paid providers/Gemini.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_l_wikidata.py`
- `apps/agent/tests/test_wikidata_query_filters.py` (new offline tests only)
- `apps/agent/bench/review/2026-12-12_wikidata_fmcg_filter_probe.json`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/49_wikidata_fmcg_filter_probe.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run full agent `pytest -q`, API `npx jest --runInBand`,
and `git diff --check` before closing this slice.

### Slice 21 — Reject navigation headings as operation claims

Tighten first-party operation-noun extraction so a navigation/menu heading
such as `Manufacturing Facilities` cannot become a company operation claim.
An operational noun must be in a bounded context with an explicit first-party
subject (`we`/`our`) and an operation/operations statement, or a directly
attributed company subject and verb. Keep exact visible-text excerpts and
accept existing positive statements such as `Our quality operations include
production, packaging and distribution` and `Tapal Tea ventured into exports`.

Rerun the v3 pilot and update its generated artifacts. Keep all unknown,
blocked, parked, and missing evidence visible. Do not infer operation from a
product menu, page title, navigation item, or URL slug.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tests/test_navigation_operation_claim_guard.py` (new offline tests only)
- `apps/agent/bench/review/2026-12-12_fmcg_v3_campaign_results.json`
- `apps/agent/bench/review/2026-12-12_fmcg_v3_page_inspection.json`
- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot_v3.json` (generated output)
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot_v3.md` (generated output)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/48_navigation_operation_claim_guard.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run full agent `pytest -q`, API `npx jest --runInBand`,
and `git diff --check` before closing this slice.

### Slice 20 — FMCG address city extraction hardening

Fix the deterministic city extractor for first-party head-office/address text
that contains a suite/plot abbreviation such as `Suite No.` before the city.
Only accept Karachi/Lahore/Islamabad when the exact city is present in the
same bounded address span; preserve the verbatim source excerpt and reject
unrelated sentences. This is an extraction fix only: no default city,
inference, or policy relaxation is allowed.

Rerun the v3 Karachi FMCG pilot for the same five candidates and update the
generated inspection/results/benchmark artifacts. Keep the parked National
record parked and keep the nfoods candidate visibly blocked/unknown when the
site refuses the crawl. Paid providers and Gemini remain disabled.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tests/test_fmcg_address_city_extraction.py` (new offline tests only)
- `apps/agent/bench/review/2026-12-12_fmcg_v3_page_inspection.json`
- `apps/agent/bench/review/2026-12-12_fmcg_v3_campaign_results.json`
- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot_v3.json` (generated output)
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot_v3.md` (generated output)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/47_fmcg_address_city_extraction.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run full agent `pytest -q`, API `npx jest --runInBand`,
and `git diff --check` before closing this slice.

### Slice 18 — OSM FMCG buyer-focused discovery filters

Map the owner-confirmed FMCG/food/beverage/consumer-goods industry values to
OSM industrial, food-production, craft, wholesale, and distribution tags
instead of falling back to generic restaurant/retail filters. Preserve the
existing generic and legacy industry behavior for unrelated campaigns. OSM
tags remain source facts; never relabel a restaurant or shop as a manufacturer
without an observed OSM tag. Keep User-Agent, ODbL provenance, rate limits,
cache scoping, endpoint failover, and visible errors unchanged.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_j_osm.py`
- `apps/agent/tests/test_osm_fmcg_filters.py` (new offline tests only)
- `apps/agent/bench/review/2026-12-12_osm_karachi_fmcg_candidates.json` (live free-source artifact)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/45_osm_fmcg_buyer_filters.md`

No database writes, seed/gold edits, paid-provider/Gemini calls, or existing
test edits are allowed. Run full agent `pytest -q`, API `npx jest --runInBand`,
and `git diff --check` before closing this slice.
### Slice 63 — Verified free-source mix and official-domain prioritization

Repair the verified-only discovery waterfall so an OSM batch cannot fill the
campaign limit before the explicitly enabled Wikidata source is queried. When
`verified_only` is true and OSM/Wikidata are selected, run both free public
sources, preserve visible source errors, deduplicate candidates, and prioritize
records with an explicit source-provided website/domain ahead of domainless map
records. Legacy campaigns without `verified_only` must retain their existing
limit short-circuit behavior.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/waterfall.py`
- `apps/agent/tests/test_verified_free_source_mix.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/63_verified_free_source_mix.md`

No live campaign rerun, database writes, seed/gold edits, paid-provider/Gemini
calls, dependency changes, file deletes/renames, or existing test edits are
allowed. Run the focused tests, full agent `pytest -q`, API
`npx jest --runInBand`, and `git diff --check` before closing this slice.
### Slice 64 — Read-only verified free-source mix probe

Run one bounded, read-only Karachi/Pakistan FMCG discovery probe through the
verified-only waterfall after Slice 63. Select only tenant-approved OSM and
Wikidata connectors, preserve every source error, and record candidate names,
explicit source-provided websites, source URLs, and the provider ledger. This is
an operational probe only: no campaign, DB, seed, or gold-set writes.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/review/2026-12-12_verified_free_source_mix_probe.json`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/64_verified_free_source_mix_probe.md`

No paid-provider/Gemini calls, domain guessing, contact extraction, DB writes,
or existing-test edits are allowed. Record exact free-source failures and run
`git diff --check` before closing this slice.
### Slice 65 — Read-only official-domain crawl and company-fit evidence

Using only the five explicit Wikidata P856 websites from Slice 64, run the
official-domain resolver and a bounded first-party crawl for resolver-PASS
candidates. Record robots/crawl outcomes, source-backed contacts, named
decision-makers, verbatim claim fields, and the confirmed Karachi FMCG v3 fit
decision. This is Review Queue evidence only: no domain approval or DB lead
write is allowed.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/review/2026-12-12_verified_domain_crawl_fit.json`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/65_verified_domain_crawl_fit.md`

No paid-provider/Gemini calls, domain guessing, migrations, seeds, DB writes,
or existing-test edits are allowed. Preserve robots and crawl-policy outcomes
and run `git diff --check` before closing this slice.
### Slice 66 — Canonical Pakistani phone contact deduplication

Use the existing free deterministic `normalize_phone()` only for the merge key
inside `merge_contact_evidence()`. Local and international spellings of the
same Pakistani number must become one contact row while preserving the first
observed value and every source URL/excerpt. Email/person deduplication and
evidence requirements must remain unchanged.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tests/test_contact_phone_canonicalization.py` (new offline test only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/66_contact_phone_canonicalization.md`

No live crawl, DB write, paid-provider/Gemini call, migration, seed/gold edit,
dependency change, or existing-test edit is allowed. Run the focused test, full
agent `pytest -q`, API `npx jest --runInBand`, and `git diff --check`.
### Slice 67 — Frozen real probe cohort for KPI measurement

Add the real, read-only Slice 64/65 probe and crawl observations as a frozen
benchmark result cohort. Include only explicit Wikidata source URLs, resolver
status, first-party source URLs, verbatim contact excerpts, observed timestamps,
robots/source errors, and zero paid/Gemini counts. Do not add companies to
`seeds.csv` or `gold.csv`, do not infer human labels, and keep
`domain_status=UNKNOWN` until a human approves the domain.

Run the existing offline benchmark runner against the cohort. Contact yield,
unsourced-contact rate, source errors, and robots counts may be measured; recall,
official-domain precision, and the 2pp release gate must remain `UNVERIFIED`
without human gold rows.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/review/2026-12-12_frozen_real_probe_cohort.json`
- `apps/agent/bench/runs/2026-12-12_frozen_real_probe.json` (generated)
- `apps/agent/bench/reports/2026-12-12_frozen_real_probe.md` (generated)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/67_frozen_real_probe_cohort.md`

No DB writes, campaign rerun, seed/gold edits, paid-provider/Gemini calls,
dependency changes, or existing-test edits are allowed. Run the benchmark,
`pytest -q`, `npx jest --runInBand`, and `git diff --check`.
### Slice 68 — Real-page attribution audit for remaining NEEDS_EVIDENCE rows

Inspect the fetched first-party text for Millac Foods and Cherish Foods against
the confirmed Karachi FMCG v3 gate. Record exact excerpts explaining why
historical company names, product/navigation text, Lahore operating locations,
or third-party testimonials cannot satisfy a current Karachi company-fit rule.
This is an evidence audit only; do not loosen extraction or eligibility rules
and do not persist contacts or leads.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `apps/agent/bench/review/2026-12-12_real_page_attribution_audit.json`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/68_real_page_attribution_audit.md`

No DB writes, campaign rerun, paid/Gemini calls, seed/gold edits, code changes,
or existing-test edits are allowed. Run `git diff --check` before closing.

### Slice 69 — Bounded verified-only OSM query payload

Reduce avoidable Overpass timeouts for verified-only free campaigns without
changing legacy discovery semantics. The verified-only path may use a compact,
bounded query (shorter timeout, tags+center output, capped result size); normal
campaigns keep the existing query unchanged. Provider failures must remain
visible and no paid provider or Gemini call may be introduced.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_j_osm.py`
- `apps/agent/tests/test_osm_verified_query_budget.py` (new offline test only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/69_osm_verified_query_budget.md`

No live campaign rerun, DB write, migration, seed/gold edit, dependency change,
or existing-test edit is allowed. Run the focused test, full agent `pytest -q`,
API `npx jest --runInBand`, and `git diff --check`.

### Slice 74 — Direct transport for free public sources

Make free public-source HTTP calls independent of a dead machine-wide proxy by
using `trust_env=False` for the website scraper, OSM/Nominatim/Overpass, and
Wikidata clients. This must not bypass crawl policy, robots, rate limits,
redirect/SSRF checks, or the global paid-provider lock. Do not alter paid
provider clients or keys. Add offline tests that assert the direct transport
flag without making live requests.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/scraper.py`
- `apps/agent/sources/layer_j_osm.py`
- `apps/agent/sources/layer_l_wikidata.py`
- `apps/agent/tests/test_direct_free_transport.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/74_direct_free_transport.md`

No paid API, Gemini call, migration, seed/gold edit, file deletion/rename, or
existing-test edit is allowed. Run the focused test, full agent `pytest -q`,
API `npx jest --runInBand`, web typecheck/build, and `git diff --check`.

### Slice 76 — Legacy-schema evidence persistence fallback

Support the current local database when the optional `SourceDocument`/`Claim`
tables have not been migrated, without running a migration and without
silently losing the condition. Wrap only those evidence inserts in a savepoint;
on PostgreSQL `42P01` for the evidence tables, retain the real company/lead/
contact persistence, keep validated evidence in lead metadata, and surface an
`evidencePersistenceWarnings` entry in the run summary. Any unrelated database
error must still fail the save. Raw page text must never be persisted.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/db.py`
- `apps/agent/orchestrator/nodes.py`
- `apps/agent/tests/test_legacy_schema_evidence_fallback.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/76_legacy_schema_evidence_fallback.md`

No migration, seed/gold edit, paid API, Gemini call, file deletion/rename, or
existing-test edit is allowed. Run the focused test, full agent `pytest -q`,
API `npx jest --runInBand`, web typecheck/build, and `git diff --check`.

### Slice 75 — Confirmed-ICP first-party website evidence stage

When a campaign has a confirmed ICP policy and an official domain has passed
the resolver, always include `LAYER_G_WEBSITE` in the A3 company-fit and
post-gate contact active-source set. The API may provision only OSM/Wikidata;
website crawling is the required free evidence stage and must not be skipped
because its optional tenant registry row is absent. Keep unconfirmed/legacy
behavior unchanged, and preserve crawl policy, robots, rate limits, provenance,
and the paid-provider lock. Add offline regression coverage for both research
and contact stages.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/agents/a3_research.py`
- `apps/agent/tests/test_campaign_icp_policy_propagation.py` (append-only tests)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/75_confirmed_icp_website_stage.md`

No paid API, Gemini call, migration, seed/gold edit, file deletion/rename, or
existing-test edit is allowed. Run the focused test, full agent `pytest -q`,
API `npx jest --runInBand`, web typecheck/build, and `git diff --check`.

### Slice 77 — Wikidata organization/company buyer recall

Keep the existing country/company query shape for compatibility, but also
allow explicit Wikidata `company` and `organization` types so real FMCG
companies that are not typed exactly as `business enterprise` are not dropped.
For owner-confirmed
FMCG terms, exclude explicit service/food-delivery/restaurant/retail industry
labels from discovery. These are query filters only: no search term becomes a
company fact, and first-party domain resolution, crawl evidence, and the ICP
gate remain authoritative. Add offline query regressions without changing
existing tests.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_l_wikidata.py`
- `apps/agent/tests/test_wikidata_buyer_query.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/77_wikidata_buyer_query.md`

No paid API, Gemini call, migration, seed/gold edit, live campaign rerun until
the offline gate is green, file deletion/rename, dependency change, or
existing-test edit is allowed. Run the focused test, full agent `pytest -q`,
API `npx jest --runInBand`, web typecheck/build, and `git diff --check`.

### Slice 78 — First-party inline decision-maker evidence

Close the remaining free-only pilot gap where an official company page names a
senior person inline (for example, `Mr. Sikander Sultan, Chairman, Shan Foods`)
but the contact extractor only recognizes heading/card pairs. Extract a person
and title only when both occur in the same fetched DOM block, the complete
verbatim block is present in fetched page text/HTML, and the source URL and
observed timestamp are present. Do not pair names or titles across sibling or
parent blocks, do not infer an owner when no name is shown, and preserve all
existing hidden-tag, relation-word, and source provenance guards. Feed the
result through the existing `website_contacts` -> A5 path so persistence stays
unchanged. Add only offline regressions; do not edit existing tests.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/tests/test_first_party_decision_makers.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/78_first_party_decision_makers.md`

No paid API, Gemini call, migration, seed/gold edit, dependency change,
file deletion/rename, or existing-test edit is allowed. Run focused tests, full
agent `pytest -q`, API `npx jest --runInBand`, web typecheck/build, and
`git diff --check`. A real pilot rerun is optional and must remain bounded,
free-only, and read-only with respect to protected rows.

### Slice 81 — Final bounded campaign and persistence evidence

Record the final same-campaign free-only verification after Slices 78–80. Use
only the existing campaign ID, never create a second campaign, and report DB
rows for discovered companies, review/qualified outcomes, official-domain
review metadata, source-backed contacts, named DecisionMakers, and visible
provider failures. Record protected-row counts before/after and keep paid and
Gemini calls at zero. This is an evidence log only; do not edit code, tests,
schema, seeds, or gold labels.

Allowed files:

- `docs/codex/TASK.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/81_final_campaign_verification.md`

No new campaign, migration, seed, cleanup, user/login mutation, paid API,
Gemini call, or existing-test edit is allowed. Run read-only DB queries and
health/build checks only.

### Slice 80 — Bounded official-domain transient retry

Make the source-provided official-domain resolver resilient to one transient
network/5xx/rate-limit failure without changing its evidence threshold or
abstention semantics. Retry at most once, honor a bounded `Retry-After` delay,
and acquire the existing website rate limiter for every attempt. Never retry
robots, policy, CAPTCHA, login, unsupported-content, circuit-open, or other
hard blocks; the final failure must remain visible as `UNKNOWN` with its source
outcome. Add offline tests for transient recovery and hard-block no-retry.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/domain_resolver.py`
- `apps/agent/tests/test_domain_resolver_retry.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/80_domain_resolver_retry.md`

No paid API, Gemini call, migration, seed/gold edit, dependency change,
file deletion/rename, or existing-test edit is allowed. Run focused tests, full
agent `pytest -q`, API `npx jest --runInBand`, web typecheck/build, and
`git diff --check`. A real pilot rerun is optional and must remain bounded,
free-only, and read-only with respect to protected rows.

### Slice 79 — Invalidate website cache after evidence extractor change

Invalidate older website-analysis payloads after the Slice 78 contact extractor
change so a long-lived worker cannot serve a pre-extractor `v7` payload and
silently omit newly grounded inline decision-makers. Bump only the Layer G
cache namespace to `v8`; preserve org, crawl-mode, company, domain, robots,
rate-limit, and paid-provider boundaries. Add one offline regression proving
the contact cache lookup uses the new namespace. Do not edit existing tests.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_g_website.py`
- `apps/agent/tests/test_website_cache_version.py` (new offline test only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/79_website_cache_version.md`

No paid API, Gemini call, migration, seed/gold edit, dependency change,
file deletion/rename, or existing-test edit is allowed. Run focused tests, full
agent `pytest -q`, API `npx jest --runInBand`, web typecheck/build, and
`git diff --check`. A real pilot rerun is optional and must remain bounded,
free-only, and read-only with respect to protected rows.

### Slice 71 — Second-campaign preflight packet (no execution)

Prepare an owner-reviewable preflight for the next single bounded Karachi FMCG
campaign. This slice must not create a campaign, mutate the DB, alter users,
organizations, saved ICPs, source/service configs, seeds, or gold labels. Record
only the exact proposed config, protected-row invariants, zero-paid/Gemini
guardrails, and the read-only verification queries that will be run after an
explicit owner approval.

Proposed config: Pakistan/Karachi, `industry="FMCG"`, limit 10,
`enableOsm=true`, `enableWikidata=true`, `verifiedOnly=true`, `salesOnly=true`,
`includeJobSignals=false`, and target services
`FBR_INVOICING`, `WMS`, `ORDER_BOOKING`. The packet must state that the prior
single campaign failed acceptance and that this is only a preflight, not a
second run.

Allowed files/artifacts:

- `docs/codex/TASK.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/71_second_campaign_preflight.md`

No campaign/API POST, DB write, login attempt, paid/Gemini call, migration,
seed/gold edit, dependency change, or existing-test edit is allowed. Run
`git diff --check` before closing this documentation slice.

### Slice 70 — Owner-confirmed FMCG Wikidata term expansion

When a campaign supplies the owner-confirmed shorthand `industry="FMCG"`,
expand the Wikidata label filter to the explicit approved vocabulary: `tea`,
`spices`, `beverages`, `food`, `biscuits`, `confectionery`, `consumer goods`,
and `FMCG`. This is query recall only; every returned candidate still needs an
explicit Wikidata website and later first-party domain/company-fit evidence.
Do not create company facts from the search terms, and keep other industries,
optional-industry behavior, cache scope, rate limits, and visible errors intact.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/sources/layer_l_wikidata.py`
- `apps/agent/tests/test_wikidata_fmcg_term_expansion.py` (new offline test only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/70_wikidata_fmcg_term_expansion.md`

No live campaign rerun, DB write, migration, seed/gold edit, dependency change,
or existing-test edit is allowed. Run the focused test, full agent `pytest -q`,
API `npx jest --runInBand`, and `git diff --check`.

### Slice 72 — Owner-confirmed campaign ICP policy wiring

Allow a campaign creator to pass an explicit, owner-confirmed `icp_policy` in
the campaign config so the existing company-fit gate and service-fit pipeline
can enforce observed buyer criteria during a real campaign. The API must copy
only the validated policy fields into the campaign snapshot and agent dispatch;
unconfirmed or malformed policies must be ignored or rejected fail-closed and
must never become observed company facts. Existing `icpId`/SavedIcp behavior
and legacy campaigns remain unchanged. No SavedIcp row is created, updated, or
deleted by this slice.

Allowed files:

- `docs/codex/TASK.md`
- `apps/api/src/campaigns/campaigns.service.ts`
- `apps/api/src/campaigns/campaigns.policy.spec.ts` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/72_campaign_icp_policy_wiring.md`

The normalized policy is accepted only for `SUPER_ADMIN`, requires
`confirmed=true`, a non-empty `id`, an integer `version >= 1`, and string-list
criteria (`cities`, `industries`, `business_types`, `target_services`,
`operational_terms`) plus optional bounded employee/role fields. No paid API,
Gemini call, schema migration, seed/gold edit, file deletion/rename, or
existing-test edit is allowed. Run the new focused Jest test, full agent
`pytest -q`, API `npx jest --runInBand`, and `git diff --check`.

### Slice 73 — Preserve confirmed ICP policy through the agent graph

Keep the API-dispatched, owner-confirmed `icp_policy` in the LangGraph state
schema so discovery, company-fit, contact, and scoring stages receive the same
validated snapshot. This is state propagation only: do not infer facts, weaken
eligibility, or alter legacy/unconfirmed behavior. Add an offline regression
test proving a confirmed policy survives graph state validation and is consumed
by the company-fit gate. No database schema or row changes are allowed.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/orchestrator/state.py`
- `apps/agent/tests/test_campaign_icp_policy_propagation.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/73_campaign_icp_policy_propagation.md`

No paid API, Gemini call, migration, seed/gold edit, file deletion/rename, or
existing-test edit is allowed. Run the focused test, full agent `pytest -q`,
API `npx jest --runInBand`, and `git diff --check`.

### Slice 82 — Enforce human-gold benchmark input contract

Make the file-backed benchmark fail closed to `UNVERIFIED` unless the supplied
gold CSV contains at least 150 unique company rows with explicit human label
metadata. Each row must include a company name, parseable
`official_domain_confirmed`, non-empty `label_source`, and non-empty `labeler`;
confirmed rows must also include an expected domain. Duplicate company names or
invalid/missing labels must remain unverified. Do not alter the in-memory
synthetic fixture behavior of `build_baseline_report`, which existing offline
tests use only to exercise metric arithmetic. Never create or edit
`seeds.csv`/`gold.csv` data in this slice.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/run_bench.py`
- `apps/agent/bench/report.py`
- `apps/agent/tests/test_bench_input_validation.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/82_human_gold_input_contract.md`

Add offline tests for fewer than 150 rows, duplicate/malformed rows, and a
valid 150-row in-memory packet. Run the full agent `pytest -q`, API
`npx jest --runInBand`, web typecheck/build, and `git diff --check`. No paid or
Gemini calls, migrations, seeds, dependency changes, file deletion/rename, or
existing-test edits are allowed.

### Slice 83 — Correct stale pre-contract benchmark artifacts

Correct the four tracked Day 7 benchmark run/report pairs that predate the
human-gold input contract and currently say `Human-labeled gold rows: 150`.
Keep the original files and operational observations, but mark the 150 input
rows as `UNVERIFIED` (not human-labelled), set gold-dependent recall/coverage
values to `UNVERIFIED`, and record the current truth that `gold.csv` has zero
validated rows. Do not delete or rewrite unrelated benchmark artifacts.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/runs/2026-12-12_fmcg_v3_review_packet_readiness.json`
- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot_v2.json`
- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot.json`
- `apps/agent/bench/runs/2026-12-12_reviewed_packet_smoke.json`
- `apps/agent/bench/reports/2026-12-12_fmcg_v3_review_packet_readiness.md`
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot_v2.md`
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot.md`
- `apps/agent/bench/reports/2026-12-12_reviewed_packet_smoke.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/83_stale_benchmark_artifact_correction.md`

Run `git diff --check`; no code, tests, seeds/gold rows, dependencies,
migrations, paid/Gemini calls, or file deletion/rename are allowed.

### Slice 84 — Keep pending-review leads out of the sales list

Enforce the owner decision that companies/leads with unconfirmed official
domains are visible only in the Review Queue. When `GET /leads` has no explicit
status filter, add a server-side `status != NEEDS_REVIEW` predicate. Preserve
the explicit `status=NEEDS_REVIEW` query used by Review Queue, tenant and
`SALES_REP` assignment isolation, pagination, exports, and all other statuses.
Do not mutate rows or add a schema field; this is a read-path visibility guard.

Allowed files:

- `docs/codex/TASK.md`
- `apps/api/src/leads/leads.service.ts`
- `apps/api/src/leads/leads.visibility.spec.ts` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/84_review_queue_visibility.md`

Add offline tests for the default exclusion and explicit Review Queue inclusion.
Run full agent `pytest -q`, API `npx jest --runInBand`, web typecheck/build,
and `git diff --check`. No existing-test edits, migrations, seeds, paid/Gemini
calls, dependency changes, or file deletion/rename are allowed.

### Slice 85 — Identity-deduplicate the human-review cohort

The source-backed review exporter currently deduplicates only by source URL and
domain. The same company can therefore consume multiple rows when it appears in
Wikidata, OSM, a chamber, or a registry under different source URLs. Refine the
exporter so the finite review packet contains one row per normalized company
name and one row per explicit domain. The first valid source row wins; do not
merge facts, infer identity beyond normalized name/domain equality, assign human
labels, or modify `bench/seeds.csv` / `bench/gold.csv`.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/review_cohort.py`
- `apps/agent/tests/test_review_cohort_identity.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/85_review_cohort_identity_dedup.md`

Add offline tests for the same company arriving from different source URLs and
different names sharing one explicit domain. Run the focused test, full agent
`pytest -q`, API `npx jest --runInBand`, and `git diff --check`. No paid/Gemini
calls, migrations, seeds/gold edits, dependencies, existing-test edits, or file
deletion/rename are allowed.

### Slice 86 — Promote company leads after official-domain approval

The owner decision is that approving an official domain with company-site and
cross-reference evidence puts all of that company's leads into the sales list.
The current approval path updates only the Company row, leaving `NEEDS_REVIEW`
leads hidden by the default sales-list read guard. After a successful,
tenant-scoped domain approval, promote only that company's
`NEEDS_REVIEW` leads to honest `DISCOVERED` status. Preserve every other lead
lifecycle status, assignment, evidence, and tenant boundary. Record the number
promoted in the existing `DOMAIN_REVIEW_APPROVED` audit payload and response.
Update the Review Queue success message so it reflects that existing leads are
now sales-visible and enrichment is only a refresh step.

Allowed files:

- `docs/codex/TASK.md`
- `apps/api/src/leads/leads.service.ts`
- `apps/api/src/leads/leads.domain-approval.sales.spec.ts` (new offline tests only)
- `apps/web/app/(dashboard)/review-queue/page.tsx`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/86_domain_approval_sales_visibility.md`

Add offline tests proving tenant/company/status scoping, promotion count, and
preservation of non-`NEEDS_REVIEW` statuses by the update predicate. No schema
migration, seed/gold edit, paid/Gemini call, dependency change, existing-test
edit, file deletion, or rename is allowed. Run focused and full API Jest,
agent `pytest -q`, web `pnpm typecheck`, web `pnpm build`, and `git diff --check`.

### Slice 87 — Deduplicate already-exported review packets

The identity dedupe added to candidate export must also apply when the CLI
receives an existing `PENDING_HUMAN_REVIEW` JSON envelope. Loading and re-saving
such a packet must not preserve duplicate normalized company names or explicit
domains. Validate every row first, keep the first valid row, and leave all
labels blank; do not merge facts or write benchmark seed/gold files.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/review_cohort.py`
- `apps/agent/tests/test_review_cohort_identity.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/87_review_packet_loader_dedup.md`

Add an offline test for a duplicate already-exported packet. Run the focused
test, full agent `pytest -q`, API `npx jest --runInBand`, and `git diff --check`.
No paid/Gemini calls, migrations, seeds/gold edits, dependencies,
existing-test edits, file deletion, or rename are allowed.

### Slice 88 — Preserve bounded review-export validation

Keep the review exporter bounded: once the requested number of unique valid
rows is reached, later input rows must not be validated or able to fail that
bounded export. This preserves the original limit contract while retaining the
identity dedupe for names/domains and the strict validation of rows actually
selected. Add an offline regression with a valid first row and malformed later
row at `limit=1`.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/review_cohort.py`
- `apps/agent/tests/test_review_cohort_identity.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/88_bounded_review_export.md`

Run the focused test, full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check`. No paid/Gemini calls, migrations, seeds/gold edits,
dependencies, existing-test edits, file deletion, or rename are allowed.

### Slice 89 — Campaign output evidence audit (owner goal correction)

For every real campaign, provide a deterministic, read-only cross-check of the
app output against freshly supplied public/source-backed page evidence. This
slice must not wait for owner-labelled gold rows and must not invent labels,
companies, contacts, or facts. It compares only claims and contacts already
present in a campaign result with caller-supplied fetched page text/HTML.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/bench/campaign_output_audit.py` (new deterministic helper)
- `apps/agent/tests/test_campaign_output_audit.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/89_campaign_output_evidence_audit.md`

The helper must:

- verify claim excerpts and values are exact substrings of the fresh page text,
  keep source host/company identity aligned, and report `SUPPORTED`, `CONFLICT`,
  `MISSING`, `STALE`, or `UNVERIFIED` without mutating the campaign result;
- verify contact excerpts/source URLs/observed timestamps, deduplicate contacts,
  and report source-backed versus unsourced contacts and all evidence gaps;
- preserve domain-review semantics: an audit can corroborate or flag a domain,
  but cannot auto-approve a Review Queue row or change lead status;
- accept a caller-provided page map/fetch result so tests remain offline and no
  paid provider, Gemini, database, migration, seed, or network call is made.

Append offline tests for supported claims, conflicting fresh values, missing or
stale evidence, foreign-host rejection, contact deduplication, unsourced
contact detection, and zero provider calls. Run focused tests, full agent
`pytest -q`, API `npx jest --runInBand`, and `git diff --check`.

### Slice 90 — Wire campaign output audit into persisted campaign runs

Invoke the Slice 89 deterministic audit immediately before `save_result` for
real/persisted campaigns. Re-fetch only source URLs already present in the
campaign's source-backed claims/contacts (plus the explicit company website)
through the existing `scrape_url` policy/robots/rate-limit path. Keep the
operation bounded and sequential per host. A blocked, missing, or failed fetch
must remain visible in the audit digest; it must not become an empty successful
result.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/orchestrator/graph.py`
- `apps/agent/orchestrator/nodes.py`
- `apps/agent/orchestrator/state.py`
- `apps/agent/tests/test_campaign_output_audit_integration.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/90_campaign_output_audit_integration.md`

The stage must:

- run for normal persisted campaign dispatches and skip only explicit
  `skip_db_persist` test/smoke runs;
- fetch no URL outside the campaign's existing source/official hosts, honor
  crawl policy and robots, and make zero paid-provider/Gemini calls;
- store only a bounded audit digest (statuses/counts/source URLs), never raw
  fetched page text, and never mutate claims, lead scores, statuses, domain
  approval, or Review Queue state;
- leave a visible `SKIPPED`, `BLOCKED`, `PARTIAL`, or `COMPLETED` audit stage
  result and preserve the original campaign result on fetch failures.

Append offline tests for a supported fresh claim, a blocked/missing fetch,
bounded URL selection, raw-text non-persistence, and zero paid/Gemini calls.
Run focused tests, full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check`.

### Slice 96 — Expose evidence persistence readiness in API health

The API health endpoint currently reports database connectivity as healthy even
when migration `0012_claims_evidence` is unapplied. Add a non-breaking,
read-only readiness field that distinguishes normalized evidence persistence
(`ready`) from the legacy metadata fallback (`legacy_fallback`) and names the
required migration when degraded. Keep HTTP status and existing health fields
unchanged; do not block traffic or auto-apply anything.

Allowed files:

- `docs/codex/TASK.md`
- `apps/api/src/health/health.controller.ts`
- `apps/api/src/health/health.controller.spec.ts` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/96_health_evidence_readiness.md`

Add offline tests for ready, legacy fallback, and unknown schema-check states.
Run focused and full API Jest, full agent `pytest -q`, and `git diff --check`.
No migration, seed, DB mutation, schema change, dependency, key, paid call,
Gemini call, or existing-test edit is allowed.

### Slice 95 — Make legacy evidence fallback actionable

Keep the legacy no-migration fallback unchanged, but replace its generic
warning with a structured, visible message naming the unapplied
`0012_claims_evidence` migration and stating that validated claims remain in
lead metadata. This is observability only: no migration, schema change, DB
mutation, provider call, or change to claim/lead decisions.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/db.py`
- `apps/agent/tests/test_legacy_schema_evidence_fallback.py` (append offline assertion only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/95_legacy_evidence_warning.md`

Add an offline assertion for the migration identifier and retained-metadata
wording. Run the focused fallback test, full agent `pytest -q`, API
`npx jest --runInBand`, and `git diff --check`. No existing test edit,
migration, seed, dependency, key, or paid/Gemini call is allowed.

### Slice 92 — Manager fallback for hidden leadership

Some private companies do not publish directors, owners, CEOs, or board
members. When a named manager is explicitly shown on the company's own public
page, use that manager as a clearly-labelled fallback decision maker rather
than inventing senior contacts or using an unrelated person. Preserve the
existing source/evidence rules: same-DOM-block name/title pairing only,
verbatim source excerpts, source URL and observed timestamp required, and no
search-provider or paid-provider calls.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/page_facts.py`
- `apps/agent/agents/a5_dm_finder.py`
- `apps/agent/tests/test_manager_fallback_decision_makers.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/92_manager_fallback_decision_makers.md`

The slice must:

- retain same-block manager email/phone evidence on the person observation
  only when that channel appears in the same DOM/JSON-LD person block;
- expand deterministic manager-role matching for operations, production,
  supply-chain, procurement, sales, plant, warehouse, factory, distribution,
  commercial, marketing, finance, and HR managers without broad name/title
  pairing;
- mark named managers as `is_fallback_route=true` with
  `fallback_channel=manager_contact` only when no named executive/owner/
  director/CEO/MD candidate exists for that company;
- keep generic company routes separate from named DecisionMaker persistence;
- add offline tests for manager fallback, same-block contact channels,
  separate-block rejection, executive precedence, and zero provider calls.

Run focused tests, full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check`. Do not edit existing tests, touch web/API/schema rows,
keys, migrations, seeds, dependencies, or make live provider calls.

### Slice 97 — Correct audit finding classifications

Record the owner-reviewed corrections in the audit report without changing
application code or test behavior. C-1 to C-4 remain confirmed findings;
C-5 must be listed under partial findings. C-1 must state that the behavior
is code-confirmed but only a bug if paid providers are intended in production.
C-3 must describe the 75-day DNS fallback cache masking risk and the current
lockdown cache-read guard, without claiming ZeroBounce is permanently skipped.

Allowed files:

- `docs/codex/TASK.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/97_audit_finding_classifications.md`
- `docs/bugs/2026-12-14-all-findings.md`

No application code, tests, schema, database, keys, providers, or dependencies
may change. Verify the report diff and preserve unrelated working-tree files.

### Slice 98 — Recover Redis cache after transient outage

`CacheManager` currently disables Redis for the lifetime of an instance after a
single connection or operation failure. Add a bounded monotonic cooldown so the
memory fallback remains available immediately, while a later cache operation
retries Redis after the cooldown. A successful reconnect must clear the
backoff; failures must remain visible through the existing structured log.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/tools/cache_manager.py`
- `apps/agent/tests/test_cache_reconnect.py` (new offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/98_cache_reconnect.md`

Add offline tests for initial connect failure, cooldown suppression, successful
reconnect after expiry, and operation failure followed by recovery. Use fake
Redis clients only; no live Redis, paid provider, Gemini, database, migration,
seed, key, dependency, or existing-test changes are allowed.

### Slice 93 — Persist and show named manager fallback status

The manager fallback decision is currently present in the transient A5 payload,
but the existing DecisionMaker schema has no fallback column. Preserve the
classification without a migration by using an explicit source-type marker on
named manager fallback rows, and render that marker in the existing Decision
Maker card. Do not alter the person, contact, score, lead status, or source
evidence; this is a provenance/UI visibility change only.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/agents/a5_dm_finder.py`
- `apps/agent/tests/test_manager_fallback_decision_makers.py` (append offline tests only)
- `apps/web/components/leads/DecisionMakerCard.tsx`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/93_manager_fallback_visibility.md`

Use a stable marker ending in `_MANAGER_FALLBACK` while retaining the original
source URL. The UI must distinguish named manager fallback from the existing
unnamed general contact route and keep the source link visible. Run focused and
full agent tests, API `npx jest --runInBand`, web `pnpm typecheck`, web
`pnpm build`, and `git diff --check`. No existing-test edits, schema changes,
migrations, seeds, dependencies, keys, or paid/Gemini calls.

### Slice 94 — Record evidence-schema deployment readiness

The live local database has the legacy `Evidence` table but not the
`SourceDocument` and `Claim` tables required by migration `0012_claims_evidence`.
The agent therefore records a visible persistence warning and retains validated
claims in lead metadata. Verify and document this environment state without
running a migration, seed, reset, or destructive database action. Do not change
application behavior in this documentation-only slice.

Allowed files:

- `docs/codex/TASK.md`
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/94_evidence_schema_readiness.md`

Record the read-only migration-status output, table-presence check, existing
legacy fallback test coverage, and the exact remaining deployment action for a
human operator. No code, test, schema, DB row, key, provider, or dependency
changes are allowed.

### Slice 91 — Make persisted campaign audit fetch outcomes honest

The first bounded real Karachi FMCG run showed that the Slice 90 audit stage
places successful `OK` fetches inside `fetch_failures`. Correct the digest
contract without changing any campaign result, lead status, claim, contact, or
domain decision: retain every per-URL outcome in `fetch_results`, and reserve
`fetch_failures` for `BLOCKED` or failed fetches only. Existing crawl policy,
robots/rate limits, free-only provider lock, and zero paid/Gemini calls remain
unchanged.

Allowed files:

- `docs/codex/TASK.md`
- `apps/agent/orchestrator/nodes.py`
- `apps/agent/tests/test_campaign_output_audit_integration.py` (append offline tests only)
- `docs/codex/approvals/INDEX.md`
- `docs/codex/approvals/91_campaign_audit_fetch_outcomes.md`

Add offline tests proving successful pages are not reported as failures and
blocked/error outcomes remain visible. Do not edit existing tests, touch API,
web, database rows, keys, migrations, seeds, dependencies, or provider calls.
Run focused tests, full agent `pytest -q`, API `npx jest --runInBand`, and
`git diff --check`.
