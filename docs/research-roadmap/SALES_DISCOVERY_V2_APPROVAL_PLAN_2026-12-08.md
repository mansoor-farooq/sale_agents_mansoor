# Sales Discovery V2 — approval plan

Research date: 2026-12-08. Workspace: `E:\sale_agents`.
Status: proposal for owner approval; application implementation is NOT authorized by this document.

## 1. Decision requested

Approve an incremental upgrade from a mostly sequential discovery/enrichment pipeline to an evidence-driven research workflow with bounded feedback loops. Keep waterfall enrichment as one tool inside that workflow. A waterfall answers “which provider can fill this field?”; the upgraded workflow must also answer “which companies are relevant buyers, what evidence is missing, who currently owns the problem, and what can we honestly say?”

The intended output is a sales research pack: supported company identity, product fit, current contact route, dated context where available, a source-backed pitch draft, and explicit gaps. The intended quality target is 99% accepted-lead precision on a defined, independently reviewed population. This is a proposed target, not a measured result or guarantee. Mailbox deliverability, role correctness, citation support and sales conversion are separate metrics.

Do not replace the whole application, buy a new subscription, activate automatic outreach, or enable enforcement as part of approval of the first development slice. Preserve existing dirty Phase 0/1 and subsequent work. No application files or active TASK.md were changed during this planning run.

## 2. Current application: verified source findings

These are static findings from files inspected during this planning run. They establish implementation behavior, not production data accuracy. Links refer to the current working tree and may move with later edits.

| Area | Current evidence | Consequence / planned repair |
|---|---|---|
| Buyer search | [query_builder.py:54](../../apps/agent/tools/query_builder.py#L54) generates industry/location templates; line 92 uses only `hubs[:2]`. | Query family coverage and geographic allocation need explicit planning. Existing buyer-oriented queries are useful and should remain regression fixtures. |
| Search allocation | [layer_e_search.py:197](../../apps/agent/sources/layer_e_search.py#L197) derives a 3–10 query limit from location counts; line 211 slices the beginning of the query list. | Query order can consume the budget before later families/locations are tried. Measure this with offline fixtures and query yield telemetry. |
| People discovery | [query_builder.py:153](../../apps/agent/tools/query_builder.py#L153) defines `dm_search_queries`; repository Python search found only its definition. [a5_dm_finder.py:74](../../apps/agent/agents/a5_dm_finder.py#L74) consumes existing team/chamber/social/B2B records. | A bounded active role-research path is missing from this inspected flow. A company contact route must remain company-level. |
| Product fit | [a4_opportunity.py:22](../../apps/agent/agents/a4_opportunity.py#L22), lines 126 and 149: neutral website analysis is skipped for ordinary keyword matching; certain signal types lead to CONFIRMED. | Consume validated operational claims; test negation and explicit-service cases. A news/job signal type alone cannot establish purchase intent. |
| Claim foundation | [claims.py:96](../../apps/agent/tools/claims.py#L96) checks attributed host, excerpt, value, hash, dates and basis. | Keep and extend it. Quotation support is narrower than factual truth; this validator currently supports company-host web evidence, so external provider/registry evidence requires separate adapters and policy. |
| Eligibility integration | [evidence_shadow.py:56](../../apps/agent/tools/evidence_shadow.py#L56) uses `exclusion_checked=False`; [eligibility.py:13](../../apps/agent/tools/eligibility.py#L13) defines a versioned policy in Python. | E2 remains UNKNOWN. Persist/load immutable owner-confirmed policy revisions and explicit exclusion-list versions. |
| ICP storage | [schema.prisma:294](../../apps/api/prisma/schema.prisma#L294) defines SavedIcp targeting arrays but the inspected model has no immutable policy revision history. | Passing a policy object into A8 is not complete SavedIcp end-to-end integration. Add and test the storage-to-dispatch contract. |
| API gate | [leads.service.ts:76](../../apps/api/src/leads/leads.service.ts#L76) checks JSON outcome and expiry under an environment switch. [bulkApprove:637](../../apps/api/src/leads/leads.service.ts#L637) directly updates statuses in the inspected method. | Centralize single/bulk/status/export checks; verify tenant/subject/policy and referenced claim state, not just an ACCEPTED string. This is an existing gap for review, not a security fix made in this planning run. |
| Pitch | [a9_sales_intel.py:102](../../apps/agent/agents/a9_sales_intel.py#L102) sets grounded when a model returns a pitch; the comment explicitly says wording is not checked claim by claim. | Validate every factual sentence and bind it to approved claims and our own approved product capabilities. Current tests cover missing evidence/model failures, not semantic honesty. |
| Simulator | [waterfalls.service.ts:420](../../apps/api/src/waterfalls/waterfalls.service.ts#L420) derives a simulated hit from current quality or source reliability. | The budget accounting repair did not remove simulated HIT/VERIFIED behavior. Clearly label previews; prohibit simulation from becoming production evidence or spend. |
| UI labels | [LeadEvidenceDrawer.tsx:22](../../apps/web/components/leads/LeadEvidenceDrawer.tsx#L22) derives Strong from quality/counts, and lines 61–63 derive contact confidence heuristically. | Replace these with decision/claim statuses, dates and reasons. |
| Recovery | [graph.py:57](../../apps/agent/orchestrator/graph.py#L57) builds A1–A9 and line 87 compiles without a supplied checkpointer. | Durable recovery, idempotent external effects and atomic budget reservation still require dedicated work. |

Already valuable: FastAPI/Python agents, LangGraph orchestration, NestJS API, Prisma/Postgres, Next.js UI, claims, deterministic eligibility, crawl-policy controls, provider-status reporting, suppression infrastructure, audit trails and offline tests. Extend these rather than introduce a second orchestration platform.

Previous “phase started” reports do not establish phase completion. Current ledger and task queue are partial/stale; produce an acceptance matrix before marking any earlier phase shipped. Prior test totals in chat are historical only; no test suite was run in this documentation-only planning turn.

## 3. Competitor research and approach selection

Sources below were accessed on the research date. Commercial workflows are vendor-documented capabilities, not independent demonstrations of quality or Pakistan coverage. No paid account, source code of commercial products, API entitlement or proprietary ranking method was inspected. No “best in the world” conclusion is supported.

| Benchmark | Documented pattern and source | Apply to our product | Limit / cost decision |
|---|---|---|---|
| Clay | [GTM guide](https://www.clay.com/guides/how-to-do-gtm-engineering): source, enrich, research, verify and route; small-batch iteration. [Custom waterfalls](https://www.clay.com/changelog/custom-waterfalls): conditional provider execution. | Keep field fallback; add structured research questions, cost preview and small pilots. | Commercial, usage/credit model; no purchase proposed. Documentation does not prove our target-market coverage or accuracy. |
| Unify | [Plays documentation](https://support.unifygtm.com/articles/3322349425-getting-started-with-plays-features-and-tips): triggers, branching actions, AI qualification and per-contact non-enrollment reasons. | Signal → research → qualification → reviewed draft; preserve reasons and outcomes per play. | Requires subscriptions/integrations for its own product. Do not copy vendor conversion claims into our targets. |
| Apollo | [Company search](https://knowledge.apollo.io/hc/en-us/articles/4412658766477-Search-for-Companies), [People API](https://docs.apollo.io/reference/people-api-search), [enrichment](https://docs.apollo.io/docs/enrich-people-data). Search and contact retrieval are distinct; People Search does not return emails/phones. | Separate company discovery, role discovery and contact enrichment; enforce adapter capability contracts. | Existing adapter first; account/plan/rate-limit and permitted data use checked before activation. Website availability does not imply every API feature is entitled. |
| Common Room | [Organization research](https://www.commonroom.io/docs/using-common-room/roomie-ai/organization-research/) uses web search + AI; docs state quarterly topic refresh. [Account profiles](https://www.commonroom.io/docs/using-common-room/accounts/account-profiles/) bring account/contact/activity context together. | Account dossier and buyer committee, with visible source age and activity context. | Commercial. “Real-time” marketing does not make every underlying research field current. |

Proposed differentiation: richer Pakistan-specific buyer query families, evidence from exact pages, deterministic mandatory gates, Urdu/English company-name handling, explicit company-versus-person contacts, and pitches that expose their supporting facts. These are design objectives to benchmark, not claims that we already outperform competitors.

Two competitor concepts must stay separate:

1. Platform competitors such as Clay/Apollo: use public documentation to compare workflow capabilities and test equivalent tasks.
2. Competitors of InfoTech's sold products: build dated public battlecards for a named product and territory. Their published customer stories, partner lists and case studies may generate candidate companies; customers are not automatically dissatisfied, switching, or ready to buy. The same evidence/identity rules apply. Do not copy proprietary code, scrape gated data, or make unsupported superiority claims.

The owner has not yet named a specific competitor URL for a deep business battlecard. The four platforms above are provisional workflow benchmarks. A specific answer can refine the benchmark without blocking planner design.

## 4. Open-source/reference decisions

| Reference | Evidence inspected / status | Decision |
|---|---|---|
| [Harvey supplied repository](https://github.com/ramishaheen/harvey-best-sales-agent-) | README presents local prospecting, product training, writing/reply loops; points to a different upstream clone URL. [License file](https://github.com/ramishaheen/harvey-best-sales-agent-/blob/main/LICENSE) accessed; attempted `harvey/brain.py` was inaccessible through the research tool. Runtime/license text and full safety review are not complete. | Workflow inspiration only. Do not copy or install. Subscription-based model access is the repository's claim, not a supported production integration decision. |
| [Agentune](https://github.com/SparkBeyond/agentune) | README and [pyproject](https://github.com/SparkBeyond/agentune/blob/main/pyproject.toml) accessed; conversation/KPI optimization rather than lead truth verification. README requires Python >=3.12. | Defer; our observed test paths use Python 3.11. Need labeled outcomes first. No new framework needed for initial evaluation. Full source/license/issue review remains prerequisite to adoption. |
| [Product-Marketing-Agency](https://github.com/The-Swarm-Corporation/Product-Marketing-Agency) | [example](https://github.com/The-Swarm-Corporation/Product-Marketing-Agency/blob/main/example.py) and [license](https://github.com/The-Swarm-Corporation/Product-Marketing-Agency/blob/main/LICENSE) accessed; product image/content generation. README license wording differs from GitHub license classification. | Exclude from buyer discovery. Resolve actual license before any reuse; no reuse proposed. |
| [R2A-Sales](https://github.com/qinyh10300/R2A-Sales-Benchmark) | README describes rule-to-action evaluation with deterministic, benchmark-local mock tools. | Use as a conceptual test pattern, not a measure of lead relevance. Source/license/pinned revision review required before importing assets. |
| [sales-honesty-bench](https://github.com/A1exZabr/sales-honesty-bench) | Supplied URL could not be accessed in this run. | Unresolved. Do not substitute another repository or claim execution. |
| [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence) | Official docs support persistent checkpoints and thread-scoped state. | Extend installed LangGraph. Pin compatible packages only in a separately approved dependency slice; checkpointing alone does not make provider calls exactly-once. |
| [Trafilatura](https://github.com/adbar/trafilatura) | [Usage](https://github.com/adbar/trafilatura/blob/master/docs/usage-python.rst), [pyproject](https://github.com/adbar/trafilatura/blob/master/pyproject.toml), [Apache-2.0 license](https://github.com/adbar/trafilatura/blob/master/LICENSE) checked. | Candidate extraction improvement only if a fixed-page comparison beats current extraction; retain notices and required attribution if adopted. No installation now. |
| [RapidFuzz](https://github.com/rapidfuzz/RapidFuzz) | [MIT license](https://github.com/rapidfuzz/RapidFuzz/blob/main/LICENSE) and repository capabilities checked. | Optional candidate-matching helper; preserve license notice. Similarity never authorizes an entity merge. Benchmark against current matcher before adoption. |

No external repository is approved for direct code import. Research used moving documentation/main branches; exact commit SHAs, dependency snapshots, relevant open issues, maintenance risk and license compatibility must be recorded in the implementation decision before adoption. The origin of the previously mentioned “2025 Top 10” comparison article remains unresolved and does not justify a component selection.

Search/extraction routing should initially reuse existing adapters and crawler. A new web-search subscription, vector database, Splink, Temporal, a second agent framework or a browser farm is not justified by this audit. Price totals are intentionally unset: account entitlements, expected volume and owner budget are unknown; no provider performance/cost benchmark was executed.

## 5. Proposed architecture and exact research flow

```mermaid
flowchart TD
  A[Approved offer catalog + versioned ICP] --> B[Query planner + budget preview]
  B --> C[Company discovery and identity resolution]
  C --> D[Targeted page research and validated claims]
  D --> E{Mandatory evidence complete?}
  E -->|Missing + budget available| F[Choose bounded next research action]
  F --> D
  E -->|Unknown or failed rule| G[Needs evidence / Rejected + reasons]
  E -->|Pass| H[Current role and contact checks]
  H --> I[Final eligibility decision + ranking]
  I --> J[Claim-bound pitch draft and validation]
  J --> K[Salesperson review + export recheck]
  K --> L[Outcome feedback and held-out evaluation]
  L --> B
```

Use a LangGraph state machine with allowlisted tools and deterministic exits. Start with transparent, rules-based next-action priority: missing mandatory evidence first, then contact evidence, then optional context. After sufficient reviewed data exists, estimate useful results per cost by query family/provider/market; never let learned ranking override gates. Bounded retries, source breadth and maximum spend prevent indefinite research loops. No automatic policy changes from feedback.

Company identity and inexpensive fit checks precede expensive person/contact enrichment. Persist claims and decisions before showing accepted results. A failed contact route yields a reviewable company result with explicit missing reachability, not an invented person. The final gate rechecks the complete decision after contact evidence is available.

## 6. Stronger search: replace strings with a query plan

Every QueryPlan contains tenant, campaign, immutable ICP/offer versions, task objective, query family, location cell, language, required claim fields, permitted sources, query text, limits, and stopping reason. Search filters never become observed facts.

Query families execute in balanced batches:

1. Buyer discovery: operating companies by actual business model/products and geography.
2. Operational fit: warehouse/distribution/dealer/branch activities on identified company sites.
3. Identity confirmation: legal name, canonical domain, official address and parent/branch relationships.
4. Role research: company + required function, official leadership/team, dated appointments, with source-supported affiliation.
5. Events: dated tenders, expansion or system changes; distinguish ordinary news/hiring from explicit requirements.
6. Competitor ecosystem: public customer/partner/case-study candidates; independently verify identity and current fit.
7. Approved lookalikes: expand characteristics of owner-approved positive examples, then independently verify every result.

Allocate at least an attempted batch per requested geography/family before spending the rest on high-yield families. Do not arbitrarily slice the first generated queries. Record remaining unsearched cells when caps are reached. Exact quotas and total query cap are configured from the approved budget; do not expand geography, size or industry merely to fill requested lead count.

Illustrative templates, NOT observed companies or targeting decisions:

| Research purpose | Template |
|---|---|
| Buyer discovery | `"{buyer_business_type}" "{city}" "{country}" manufacturer distributor` |
| Warehouse fit | `site:{verified_domain} warehouse distribution depot logistics` |
| Company identity | `site:{verified_domain} "{legal_name}" address contact` |
| Current role | `"{company_name}" "{approved_role}" appointment leadership` |
| Competitor candidates | `site:{named_vendor_domain} customers "{approved_industry}"` |

Generate English/Urdu/transliteration variants only as search hypotheses. Multiword industry names may need synonyms rather than mandatory exact quoting. Negative operators are family-specific: excluding PDFs/directories from all discovery can hide useful permitted lists, while research families may deliberately seek them. Such lists are candidate sources, never proof of every company fact.

Track query execution status, candidates, duplicates, validated identities, accepted leads, rejected reasons, useful claim yield, latency and billed/reserved units. Failed queries remain failed. Deduplicate normalized queries and company candidates; do not count retries as independent coverage. Compare current templates and planner on identical saved responses before any separately authorized capped live pilot.

## 7. Offers, product fit and the pitch contract

Build an owner-reviewed offer catalog from actual configured services. Source presently includes FBR invoicing, ecommerce, WMS, order booking, ERP integration, web/mobile, cloud and custom software in A4's fallback catalog; this is not confirmation that every service or capability is commercially offered.

Each approved offer records capabilities with supporting product material, buyer operations, disqualifiers, relevant roles, approved proof/case studies, prohibited claims, and permitted positioning. Do not invent pricing, customer logos, performance savings, feature support or certifications.

Pitch generation returns structured content:

- Observed prospect fact and supporting claim IDs.
- Relevant approved capability with offer-proof IDs.
- A clearly phrased hypothesis or discovery question about business need.
- A suitable call to action, contact route and review state.
- Sentence-to-claim citations, timestamps, missing evidence and validator result.

A factual sentence must reference supporting, current, same-company claims; identifiers alone are insufficient. Deterministic checks validate references, dates, numbers, names, contacts and prohibited claims. A separate semantic check/reviewer checks actual entailment and omissions. Another model's approval is not proof of truth. Unsupported drafts stay blocked or are rewritten as questions without laundering the unsupported assertion.

Proposed default format: a short opening email, call opener, WhatsApp draft if that business route is observed and approved, and a fuller evidence brief. These are drafts for human review. No sending, mailbox connection or unsolicited outreach automation is included in this approval.

Example structure: “Your site describes {supported operation}. Our {approved capability} supports {documented function}. Is {relevant process question} worth discussing?” It must not turn “operates a warehouse” into “has stock losses and needs our WMS.”

## 8. Data, API and UI contracts

All proposed records carry `orgId`, version, provenance, timestamps and lifecycle state. Proposed names below are new design contracts, not existing symbols to call without implementation grounding.

| Contract | Minimum fields / invariant |
|---|---|
| OfferRevision / PolicyRevision | immutable version, confirmation actor/time, approved constraints, valid-from and superseded state |
| QueryPlan / QueryAttempt | objective, family/cell, exact text, provider capability, response status, lineage, budgets, counters, stop reason |
| SourceDocument / Claim | existing foundation extended with publisher/provider reference, excerpt/path, basis, retrieved/source dates, validity, subject, conflict group, validator version |
| ExclusionListRevision | owner, scope, matching identifier, reason, effective dates, completeness/confirmation; missing list is not checked-empty |
| EligibilityDecision | tenant/company, policy/list versions, rule results, exact claim IDs, evaluation time, earliest expiry and invalidation reason |
| PersonAffiliation / VerificationEvent | person/company linkage, role source/date, method, scope, mailbox result independent of employment and permission |
| PitchDraft / PitchAssertion | text, sentence-to-claim/offer bindings, status, reviewer, blockers and freshness recheck |
| ResearchRun / ProviderCall | durable run key, action key, attempt, status, reservation, actual charge or unknown billing, request/response hashes without credentials |
| SalesFeedback | reviewed disposition, structured rejection/correction reason, optional downstream outcome and reviewer; append-only audit |

Use composite tenant-aware constraints/references in new relations. Never trust client-supplied org, accepted status or internal execution switches. API, single/bulk approval, status changes, export and future CRM sync share one authoritative eligibility boundary. Recheck policy/list changes, revoked/expired/conflicting claims, person employment, suppression and exact subject identity. Close write/read races with transactional/version checks at export/approval; make invalidation observable.

UI workspaces: campaign plan/cost preview; discovery coverage; account brief; buyer committee; evidence drawer; review queue; pitch studio; provider/budget health. Replace heuristic Strong/High with supported states. Show “checked at” separately from “source dated”; show a shortfall funnel and counts/reasons without falsely implying accepted status from a score. Migration compatibility must preserve old API consumers while old heuristic fields are deprecated.

## 9. Freshness, safety and operational controls

Initial windows reuse the prior roadmap as proposals: company identity 90 days; geography/industry 180; company contact and role 90; mailbox verification 30; expansion/news 90 from event; hiring 45 as context; tender until closing. Confirm field semantics before enforcement. Undated pages can establish “listed when checked,” not a dated buying event/current job appointment.

Retrieved text is untrusted data. It cannot invoke tools, rewrite instructions, set status or approve itself. Preserve SSRF/private-network/redirect protections, allowed-source policy, robots/terms decisions and parser budgets. Separate secret handling from page/prompt content; redact logs and exports. No new scraping of gated social profiles, no hidden tracking and no assumed permission from publicly listed contact information. Provider licensing, retention, reuse and applicable outbound requirements need explicit review for chosen deployment/market; this document makes no blanket legal compliance claim.

Reserve provider/org/campaign budget atomically before dispatch. Zero allowance means no paid tool execution; missing price/entitlement fails visibly. Reconcile reservations with actual or unknown billing, including failed calls. Retry only retryable operations using stable action keys; use a provider idempotency key where supported, otherwise a local ledger and explicit unknown-outcome state. Test duplicate delivery and crash boundaries. Checkpoints do not eliminate duplicate external effects.

Tenant-scoped caches retain original evidence timestamps. Revalidate before use; never refresh validity just by reading cache. Separate accounts, legal entities, branches, subsidiaries and people. Fuzzy/phone matching proposes merges; reversible merges retain evidence and review history.

Retention/deletion is a separate approved operational task: define field/source retention, permissions, legal holds, cache invalidation and tombstones before enabling jobs. No deletion or migration execution is approved by this plan.

## 10. Evaluation: prove improvement before claiming it

Build the evaluator, schemas and synthetic failure fixtures while owner labeling is pending. Synthetic fixtures must be labeled and isolated; they test code behavior and never establish market accuracy. Lack of a golden dataset blocks measured release acceptance, not all engineering.

Create adjudicated development and untouched held-out sets from the actual approved ICP. Include good buyers, vendors/articles/directories, wrong territory, exclusions, stale employment, company routes, contradictory passages, Urdu collisions, shared domains, injected pages, quota pressure, outages and unknown billing. Freeze a manifest with IDs/hashes; reviewers must not tune on held-out results. Keep provider bake-off labels blind where possible.

| Measure | Proposed release gate |
|---|---|
| Accepted-lead precision | 99% target for the named market/policy; report numerator, denominator and confidence interval |
| Unsupported factual assertions in accepted packs | 0 observed in release review; fail on any discovered instance |
| Citation support | >=99% separately adjudicated; 100% factual sentences have valid source bindings |
| Freshness / exclusion enforcement | 100% of accepted records pass programmed checks; zero stale/unchecked records exported |
| Wrong-person affiliation / false auto-merges | 0 observed in held-out release review |
| Duplicates among accepted | <=1% with declared entity granularity |
| Failures, no-results and quota pressure | 100% contract compliance on defined offline failure cases |
| Query/coverage improvement | Higher supported-candidate yield or recall than baseline at a matched budget, without lowering precision |
| Pitch correctness and usefulness | 100% reference validity; 0 observed unsupported facts; human relevance/usefulness scores reported independently |
| Latency / cost | p50/p95 and cost per accepted lead and reviewed pack; owner sets ceilings before live scale |

No accepted cases means precision is undefined and the release has not demonstrated value. Report recall, abstention and shortfalls alongside precision. For perspective, 300 independent, representative accepted cases with zero errors yield about a 99% one-sided 95% lower confidence bound under a binomial model. Correlated sources/markets, selective sampling or label errors invalidate that simple interpretation. A 50-company pilot can guide provider selection but cannot establish broad 99% quality. Sales replies/meetings are downstream outcomes, not proof of data correctness.

CI: deterministic tests, source-contract fixtures, adversarial evidence/pitch tests, tenant/bulk/export tests and metric regression. An absent held-out dataset must produce an explicit not-evaluated release status, not a green accuracy badge. Manual paid pilot, if approved later, uses fixed samples, exact cost cap and stop conditions.

## 11. Implementation sequence for later approval

Estimates are engineering effort ranges for one developer familiar with this codebase, excluding labeling, provider access, independent review, deployment and unknown legacy regressions. New files are proposals; each execution task must ground its own interfaces and explicit allow-list. These slices reconcile earlier incomplete phases rather than renumbering them complete.

| Slice | User-visible improvement / owning modules | Dependencies | Acceptance / risk / rollback | Effort |
|---|---|---|---|---|
| A: baseline + contracts | Honest status/acceptance matrix; evaluation schemas and replay fixtures. `docs/codex`, proposed `apps/agent/tests/eval/`. | None for scaffolding; labels for market measurement. | Historical counts clearly separated; replay works offline. Rollback unused harness; no runtime behavior change. | 2–4 days |
| B: offer + ICP revisions | Explicit what-to-sell and who-to-find. Existing SavedIcp/campaign/org API, A4 catalog, state, additive schema. | Owner confirms actual offers and mandatory targeting before acceptance activation. | Tenant-scoped immutable versions flow API→agent→decision. Compatibility risk handled by default shadow path. | 3–5 days |
| C: query planner V2 | Query-family/territory preview and coverage; balanced attempts. `query_builder.py`, `layer_e_search.py`, A1/state; proposed planner/telemetry module. | Contract A; reuse existing adapters. | Offline comparisons cover negatives, multi-location slicing and failure visibility; planner flag falls back to current templates. | 4–7 days |
| D: evidence + fit | Supported operations drive offers; negation and dated events respected. `claims.py`, crawler/page facts, A3/A4, eligibility. | B/C contracts. | Unattributed, negated, stale and contradictory claims cannot qualify. Shadow comparisons protect existing runs. | 4–7 days |
| E: identity + current roles | Buyer committee and reliable company/person routes. A2/A5/A6/A7, query builder, identity matcher, B2B adapters. | Confirmed role/company-route policy; entitlements for paid verification. | Wrong person/company contact fixtures fail safely; roll back new research branch via flag. | 4–7 days |
| F: authoritative decisions | Complete per-tenant suppression/exclusion and single/bulk/export protection. Claims/decision schema, db.py, leads API. | Owner list versions or explicit owner-confirmed empty lists; D/E. | Cross-tenant/reference/policy-expiry and concurrent revocation tests; no rollout until reviewed. Enforcement reversible per tenant. | 4–7 days |
| G: pitch studio | Evidence brief + useful drafts with factual bindings. A9, lead model/API, proposed pitch validator, web components. | Approved offer proof and claims; draft scaffolding can start earlier. | Unsupported numbers, names, needs, competitor claims and instructions blocked; drafts stay review-only. | 4–7 days |
| H: reliable execution | Recoverable runs, spend preview/ledger; truthful simulator. Graph/nodes/state, db, waterfall API, budget schema/dashboard. | Contract design; dependency approval for persistent checkpointer. | Crash/retry/concurrency tests; zero budget no paid call; no fake HIT/charge. Feature flags plus worker drain and reconciliation. | 5–9 days |
| I: unified workspaces | Evidence/decision dates, reasons and shortfall UI; feedback. Drawer, leads/companies/campaign pages, analytics and shared types. | Read contracts D/F/G/H. | No heuristic verified labels; API/UI parity, keyboard/accessibility and browser review. Backward-compatible endpoints. | 4–7 days |
| J: controlled release + expansion | Measured quality/cost, reviewed CRM packs and monitoring. Evaluation/CI, export, review queue. | Held-out labels; owner caps; CRM mapping if connector requested. | Gates above pass; small tenant canary; revert flags and pause jobs on regressions. | 3–5 days |

Total indicative engineering effort: 37–65 developer-days. Slice boundaries and estimates must be revised after baseline failures and actual data review. Work can overlap only where interfaces are stable. No “full phase done” label from completing a small slice.

First implementation approval should cover A + C's offline planner/coverage slice, with B's contracts specified concurrently. This directly addresses weak queries and produces reviewable comparisons without requiring fabricated lists, provider purchases or automatic outbound. Safety-critical existing defects (simulated verification and approval bypass paths) are explicit parallel priorities for separately reviewed slices.

## 12. Rollout, inputs, and verification limits

Additive schema changes only; design composite tenant constraints and backfill semantics before deployment. Old rows stay unverified unless evidence supports them; never synthesize source dates. Preserve APIs with versioned read contracts. Apply a separately reviewed migration only after explicit deployment authorization and backup/restore evidence. Keep research planner, new evidence consumers, pitch validator and enforcement flags independently reversible. Turning a flag off does not undo an external action, which is why initial release drafts require human review and the call ledger is retained.

Owner inputs needed at the relevant acceptance gate (not to start scaffolding): confirmed products/capabilities and case studies; ICP/territory/size/roles and company-route policy; customer/competitor/suppression list versions; budget/entitlements and permitted data sources; held-out reviewers and labels; CRM format/mapping; outbound and retention policy. Unknowns stay explicit. Existing suppression data can be integrated without pretending it covers complete customer/competitor lists.

Research-only verification in this run: read owning application sources listed above; checked official competitor/API docs; accessed supplied GitHub references with explicit failures recorded. No app code, test, configuration or TASK.md edits; no test execution, database access, paid provider requests, migration, dependency change, deletion, commit or deployment. Only this plan was added. Runtime correctness, achieved precision, Pakistan vendor coverage, paid feature entitlement, exact commercial cost and full dependency source/issue audits remain unverified.

Approval options: approve the proposed architecture and A+C first slice; request changes to competitor/product scope; or approve a different named slice. Implementation starts only after that approval.
