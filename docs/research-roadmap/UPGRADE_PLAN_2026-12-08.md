# Sales Agent Upgrade Plan: evidence-first lead intelligence

**Research and audit date:** 2026-12-08
**Repository:** `E:\sale_agents`, branch `claude/project-thread-60fzyz`, HEAD `d7173ed` **plus uncommitted changes** (the audit covers the working tree as it stood).
**Scope:** research, architecture and planning only. No application code was changed.

**Inputs.** The project path in the request was a placeholder and no separate attachments arrived. I audited `E:\sale_agents`, used the references listed inline in the request, and read [EXTRACTION_RESEARCH_ROADMAP.md](EXTRACTION_RESEARCH_ROADMAP.md) (dated 2026-12-07). That earlier roadmap is **partly out of date**: code changed after it was written, so every finding here was re-checked.

**How to read the labels**

| Label | Meaning |
|---|---|
| **[Verified]** | I read the code, ran it, or read the primary source |
| **[Claim]** | Stated by a vendor, repository author or third party; not tested |
| **[Rec]** | My recommendation |
| **[Open]** | Assumption or unresolved question |

**Limits of this research**

- No live provider calls, no database queries, no browser walkthrough. Lint and production build were not run.
- Pages that failed or gave no content: ZeroBounce API and status-code docs, Google Maps Platform terms, Cognism developer home, Seamless.AI pricing, Kaspr developer docs, Brave credit terms.
- Long pages were partly read as model-written summaries. Where a conclusion depends on that, it says so.

---

## 1. Executive recommendation

**Do not rewrite. Repair the truth model first, then add coverage.**

The stack (Next.js, NestJS + Prisma + PostgreSQL, FastAPI + LangGraph) is adequate. Tenant scoping, roles, audit log, review queue, source kill switch and the new crawler are worth keeping. The uncommitted work already removed several fabrication paths.

The remaining problem is structural: **the system has no object that means "this specific fact is supported by this specific source".** A per-source reliability number stands in for truth, so a search hit, a keyword match or a button click can become "verified" and "qualified".

Five things to do before anything else:

1. **Keep invented seed companies out of real tenants** and check whether they are already in your database.
2. **Stop "Mark Verified" from marking emails verified.**
3. **Authenticate the agent service** and stop the API forwarding arbitrary campaign config.
4. **Add a deterministic eligibility gate** over field-level claims; score only what passes it.
5. **Make failures visible**, so a broken provider can't look like "no companies found" or a completed campaign.

Buy no new data subscription yet. No vendor page I read publishes Pakistan coverage, so any purchase should follow a measured trial on your own companies.

Expected effect: **fewer accepted leads at first**. That is intended. The system should say how many it could not verify, and why.

---

## 2. Current-state audit

### 2.1 Business context found in the repository

**[Verified]** from `docs/` and seed data:

- **Seller:** InfoTech Solutions: FBR digital invoicing, e-commerce, WMS, order booking, ERP integration, websites, mobile, cloud, custom software.
- **Buyers:** operating businesses in Pakistan, Karachi first (SITE, Korangi, Landhi).
- **Not leads:** software vendors, directories, articles, job posts.
- **Users:** multi-tenant; PLATFORM_ADMIN, SUPER_ADMIN, SALES_MANAGER, SALES_REP, RESEARCHER, READ_ONLY.

**[Open]** Company size bands, priority service, mandatory buyer roles and excluded industries are not defined precisely enough to test (see section 12).

### 2.2 Pipeline trace

| Stage | Where | State today |
|---|---|---|
| Request | `apps/api/src/campaigns` | Works; passes unknown config keys through |
| Targeting | `tools/query_builder.py` | Queries include the services you sell |
| Search | `sources/layer_e_search.py` | Errors become empty results |
| Extraction | `tools/crawler.py`, `tools/page_facts.py` | New and sound; claims end up as free text |
| Enrichment | `agents/a3`–`a6`, `sources/layer_f`, `layer_i` | Weak person/contact attribution; provider mismatches |
| Verification | `agents/a7`, `tools/email_verify.py` | Email deliverability only; no role currency check |
| Ranking | `agents/a8_scorer.py` | Weighted score with no mandatory gates |
| Storage | `tools/db.py` | Query errors swallowed; reruns duplicate rows |
| Display/export | `apps/web`, `leads.service.ts` | "Verified" and "Strong" labels overstate evidence |

(Agent paths are under `apps/agent/`.)

### 2.3 What works and should stay

- **[Verified]** A1–A9 graph, API scoping by `orgId`, role and module guards, immutable audit log, review queue.
- **[Verified]** Source registry with fail-closed codes, kill switch and incidents; `CompanyMerge`, `ProviderBudget` and `SuppressionEntry` models.
- **[Verified]** Suppression is applied on export. Agent callbacks require the secret or loopback.
- **[Verified]** Uncommitted work worth committing: live FBR/SECP lookups disabled; missing website no longer counts as a need; org-scoped website cache; bounded crawler with crawl policy and SSRF checks; deterministic page claims with passage and fetch time; isolated tests (`tests/test_no_fabricated_facts.py`, `tests/test_crawler.py`).

### 2.4 Test results (run on 2026-12-08)

| Check | Result |
|---|---|
| Agent `pytest -q` (network blocked) | **89 passed** |
| API Jest | **80 passed, 1 failed** (17 suites) |
| API and web typecheck | passed |
| Lint, build, end-to-end, live providers | **not run** |

The one failure is `campaigns.service.spec.ts:35`, which expects `{id, orgId}` while the code now also filters `deletedAt: null`. It is a stale test, not an isolation regression. There are **no existing accuracy or relevance evaluation results** in the repository that I found.

### 2.5 Confirmed defects

"Probe" means I reproduced it offline with synthetic input (network, database and Redis blocked).

#### Critical

| ID | Defect | Evidence |
|---|---|---|
| D1 | Five **invented companies** are seeded into the real InfoTech organisation with confirmed needs, HOT/QUALIFIED leads, VERIFIED people and emails, fake tax numbers and verified evidence. No environment guard or demo label. | [seed.ts:391](../../apps/api/prisma/seed.ts:391) onwards |
| D2 | **One click marks an email verified.** `verify()` defaults email status to VERIFIED; the web button sends only the person status. No check runs, even with no email. Editing a contact later does not reset verification. | [decision-makers.service.ts:169](../../apps/api/src/decision-makers/decision-makers.service.ts:169), [leads/[id]/page.tsx:105](<../../apps/web/app/(dashboard)/leads/[id]/page.tsx:105>) |
| D3 | **Agent endpoints have no authentication** for campaign dispatch and company research; cache clear checks only if a secret is set. Compose publishes port 8001, the local `.env` has no `INTERNAL_AGENT_SECRET`, and campaign dispatch sends no secret header. Severity depends on whether 8001 is reachable. | [main.py:146](../../apps/agent/main.py:146), [main.py:195](../../apps/agent/main.py:195) |

#### High: false or irrelevant results

| ID | Defect | Evidence |
|---|---|---|
| D4 | Campaign `config` passes unknown keys to the agent, including `skip_db_persist` (which also disables the verified gate), `seed_companies`, `queries` and `import_rows`. | [campaigns.service.ts:85](../../apps/api/src/campaigns/campaigns.service.ts:85) |
| D5 | "Verified" gate is domain + reliability ≥ 0.80, which every search hit has. A vendor blog article passes (probe). A keyword match plus a company switchboard, with **no named person**, scores 71.88 and becomes **QUALIFIED** (probe). | [lead_quality.py:105](../../apps/agent/tools/lead_quality.py:105), [a8_scorer.py:185](../../apps/agent/agents/a8_scorer.py:185) |
| D6 | The **requested** industry, city and area are stored as **observed** company facts, then rewarded as business fit. | [layer_e_search.py:223](../../apps/agent/sources/layer_e_search.py:223), [a8_scorer.py:86](../../apps/agent/agents/a8_scorer.py:86) |
| D7 | Discovery queries contain the names of services you sell, which finds sellers of those services (probe: 2 of 3 queries). | [query_builder.py:100](../../apps/agent/tools/query_builder.py:100) |
| D8 | Operational-fit evidence is largely disconnected: website content is excluded from opportunity matching, and warehouse/distributor/field-sales flags are written only by the disabled job layer. (Static analysis, high confidence.) | `agents/a4_opportunity.py`, `agents/a3_research.py:46` |
| D9 | No active decision-maker search: `dm_search_queries()` has no caller. A5 relies on page snippets, chamber representatives and provider contacts, with no employment-currency check. | [query_builder.py:158](../../apps/agent/tools/query_builder.py:158), [a5_dm_finder.py](../../apps/agent/agents/a5_dm_finder.py) |
| D10 | **Apollo connector mismatch.** The adapter reads `name` and `email` from `mixed_people/api_search`. Apollo documents that this endpoint returns no emails or phones. With a response shaped as documented, the app records a person called "Sana", no email, the company homepage as source, confidence 0.85, and **never tries the next provider** (probe). | [layer_i_b2b.py:45](../../apps/agent/sources/layer_i_b2b.py:45), [Apollo docs](https://docs.apollo.io/reference/people-api-search) |
| D11 | Names or inboxes are attached by fragment match ("Ali Khan" receives `khalid@…`), and the company phone/WhatsApp is copied to every person (probe). A7 can then label it publicly listed or provider-sourced. | [a6_enrichment.py:38](../../apps/agent/agents/a6_enrichment.py:38), `a7_verification.py:47` |
| D12 | Entity matching strips "traders", "industries", "services", "pakistan" and all non-Latin text. "Karim Traders" and "Karim Industries" merge at 1.0; an Urdu name becomes empty (probe). A shared phone alone also merges. | [identity_matcher.py:8](../../apps/agent/tools/identity_matcher.py:8), `a2_identity.py:72` |
| D13 | A company researched under 30 days ago gets no enrichment, then the upsert overwrites its boolean facts with `false` and stamps `lastResearchedAt = NOW()`, so it can stay unrefreshed indefinitely. | [a3_research.py:64](../../apps/agent/agents/a3_research.py:64), [db.py:374](../../apps/agent/tools/db.py:374) |

#### High: labels and gates users trust

| ID | Defect | Evidence |
|---|---|---|
| D14 | Evidence is `isVerified` because of source reliability ≥ 0.85; a manually typed signal is verified for **any** URL. | [a3_research.py:96](../../apps/agent/agents/a3_research.py:96), [companies.service.ts:366](../../apps/api/src/companies/companies.service.ts:366) |
| D15 | Lead approval checks no evidence, contact or suppression. Export applies suppression but no verification gate. | [leads.service.ts:412](../../apps/api/src/leads/leads.service.ts:412) |
| D16 | "Strong" means two evidence rows of any kind; "Medium" contact confidence means any person exists; "sales ready" includes `LIKELY` and unapproved states. | `LeadEvidenceDrawer.tsx:22`, `company-quality.ts:67`, `analytics.service.ts:15` |

#### High: failure handling

| ID | Defect | Evidence |
|---|---|---|
| D17 | Provider and database errors become empty results; the campaign is marked COMPLETED whatever was persisted (probe: unreachable search returns `[]`). | `layer_e_search.py:75`, `tools/db.py:57`, `orchestrator/nodes.py:276` |
| D18 | **Pause or cancel ends as FAILED** (probe): `campaign_halted` is missing from the graph state. Resume does not redispatch; reruns duplicate people, evidence and signals. | `orchestrator/state.py`, `campaigns.service.ts:445`, `tools/db.py:501` |
| D19 | LLM model `claude-3-5-haiku-latest` is a 3.5 Haiku alias; Anthropic lists the 3.5 Haiku model retired on 2026-02-19 ([deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations); the alias itself is not listed). Failures fall back silently, and the template pitch is still flagged `grounded_in_evidence=True` (probe). The local `.env` has no LLM key at all. | [llm.py:41](../../apps/agent/tools/llm.py:41), `a9_sales_intel.py` |

#### Medium

| ID | Defect | Evidence |
|---|---|---|
| D20 | Social layer attaches the first matching page without a name check; a snippet can create an e-commerce need signal. | `layer_f_social.py:77` |
| D21 | Search, social and B2B caches are not organisation-scoped. | `layer_e:41`, `layer_f:63`, `layer_i:168` |
| D22 | `robots.txt` fetch follows redirects without the crawl-policy check (SSRF gap). DNS is checked before a separate connect (rebinding: **hypothesis**). | [scraper.py:203](../../apps/agent/tools/scraper.py:203) |
| D23 | Hunter and ZeroBounce keys travel in query strings; exception text is logged. Hunter [documents header auth](https://hunter.io/api-documentation/v2). | `layer_i_b2b.py`, `email_verify.py:72` |
| D24 | The agent never reads suppression entries, existing customers or competitors. | agent-wide search |
| D25 | Campaigns never enforce `ProviderBudget`. The waterfall **simulator** returns HIT/VERIFIED and charges credits. | `waterfalls.service.ts:419` |
| D26 | Chamber import defaults a missing city to "Karachi". | `layer_c_chambers.py` |
| D27 | Single-company refresh is rejected for lacking reliability (probe) and can create a company named after an ID. | `main.py:203` |
| D28 | The Brave adapter's results are cached and stored; [Brave's API terms](https://api-dashboard.search.brave.com/documentation/resources/terms-of-service) prohibit storing or building a database of search results. Not active locally (no key). | `layer_e_search.py` |
| D29 | Custom services default to `HIRING` signals despite the sales-only, no-job-signal policy. | `organizations.service.ts:190` |

#### Hypotheses (not reproduced)

| ID | Hypothesis | How to settle |
|---|---|---|
| H1 | Prospeo `/domain-search` no longer works. It is absent from [Prospeo's current docs](https://prospeo.io/api-docs); third-party reports say it was retired on 2026-03-01. | One live call, one credit |
| H2 | CUFinder path `/v3/companies/email-finder` is wrong. The [product is documented](https://apidoc.cufinder.io/apis/company-email-finder) but I could not confirm method or path. | One live call |
| H3 | `DATAGAMA_API_KEY` counts as "configured" but there is no adapter. | Code search confirms no call; decide to remove |
| H4 | Tenants with legacy source codes miss incident records. | Query `SourceConfig` codes |
| H5 | An empty source registry restricts nothing (`source_guard.py:100`). Confirmed in code; whether any tenant has an empty registry is unknown. | Query the database |
| H6 | Campaign dispatch can race and run two batches. | Concurrency test |

---

## 3. Assessment of your references

All repository facts **[Verified]** through the GitHub API on 2026-12-08. Performance numbers are **[Claim]**.

| Reference | What it actually is | License | Pinned | Decision |
|---|---|---|---|---|
| [ramishaheen/harvey-best-sales-agent-](https://github.com/ramishaheen/harvey-best-sales-agent-) | A **fork** (0 stars) of [ethanplusai/sellbird](https://github.com/ethanplusai/sellbird), formerly "Harvey". Application code: autonomous outbound. | Fork snapshot MIT; upstream **AGPL-3.0 from 0.4.0** (changed 2026-11-06, commit `574fb61`) | fork `e114e95`; upstream `6b118c6` | **Borrow ideas, copy no code** |
| [SparkBeyond/agentune](https://github.com/SparkBeyond/agentune) | Analyses and simulates **conversational** agents | Apache-2.0 | `edf1959` (2026-01-14, v0.1.1 beta) | **Exclude**: you have no conversation outcomes |
| [The-Swarm-Corporation/Product-Marketing-Agency](https://github.com/The-Swarm-Corporation/Product-Marketing-Agency) | One large script that generates product marketing images | LICENSE says Apache-2.0, README says MIT | `d6c14c6` (2025-09-02) | **Exclude**: unrelated problem |
| [qinyh10300/R2A-Sales-Benchmark](https://github.com/qinyh10300/R2A-Sales-Benchmark) | Benchmark of rule-following by chat sales agents under pressure | **No license** (`LICENSE-PENDING.md`: all rights reserved) | `9430c6e` (one commit) | **Ideas only** |
| [A1exZabr/sales-honesty-bench](https://github.com/A1exZabr/sales-honesty-bench) | Seller/buyer/judge honesty test with required material facts (TypeScript) | MIT | `94cacf7` (2 commits) | **Adopt the pattern** for pitch tests later |

**Notes**

- **Harvey/Sellbird.** Useful patterns: a deterministic pre-send gate (`harvey/gate.py`) where only verified email is sendable, explicit `verified / risky / guess / invalid` states (`harvey/integrations/email_finder.py`), and tool-less handling of untrusted text. Not suitable: it **guesses address patterns** (default `{f}.{l}`), and its LinkedIn integration drives a browser with your cookies, which its own README says breaks LinkedIn's terms.
- **R2A.** **[Claim]** compliance of 89.9–99.1% in static tests falls to 3.0–17.3% interactively. Its known-issues file says the human calibration summary is missing. The transferable ideas: verify actions against system state, do not let a good score offset a hard violation, and include allowed-action controls so "refuse everything" does not pass.
- **sales-honesty-bench.** A pilot (one dialogue per cell, one judge, fictional niches). It measures conversation honesty, **not** lead-data accuracy.

### "2025's Top 10 Best Sales Intelligence Platforms"

**[Open] Origin unresolved.** GitHub code search found nothing under that title. The closest hit is [bcoop492/sales-intelligence-tools](https://github.com/bcoop492/sales-intelligence-tools) (`9980a56`): titled "Top **14** …", README only, no license, 1 star. I am **not** treating it as your source.

Either way, a comparison article is **not reusable software**. Its accuracy percentages, database sizes, prices and compliance statements are unverified marketing claims and none are used in this plan. The vendors it names are assessed from their own pages in section 5.

---

## 4. Better alternatives, by capability

Principle: add a dependency only where a defect or missing capability above needs it.

### Search and source discovery

**[Rec] Keep Serper primary, Tavily fallback. Disable Brave** until you have a plan whose terms allow storage.

- [Serper terms](https://serper.dev/terms) (updated 2024-05-29) do not address storage, caching or AI use. Silence is not permission: **[Open]**, ask them in writing.
- [Tavily terms](https://www.tavily.com/terms) (2026-05-04) §6.5 lets Tavily and its AI providers use inputs and outputs to train models. Send no personal names, tenant identifiers or customer lists in queries.
- The larger win is **query design** (D7): search for the buyer ("textile manufacturer Korangi"), never for the service you sell.

Excluded:

- [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0, `4101794`): scrapes other engines; adds terms and reliability risk.
- [Google Places](https://developers.google.com/maps/documentation/places/web-service/policies): copying and saving business names and addresses is restricted; only place IDs may be kept indefinitely. Unsuitable as a lead database.
- [OpenStreetMap](https://www.openstreetmap.org/copyright): ODbL share-alike; the [public Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/) forbids systematic POI downloads. Not needed now.

### Pakistan-specific sources

- **[Rec]** The best source available to you is probably **licensed or permitted lists** (chambers, trade associations, your own CRM) loaded through the existing import path, with the permission recorded.
- [FBR Active Taxpayer List](https://www.fbr.gov.pk/categ/active-taxpayer-list-income-tax/51147/30859/%2071167): the page says it is updated every Monday; I saw no file or API on it. Keep import-only.
- [SECP name search](https://eservices.secp.gov.pk/eServices/NameSearch.jsp): a web form; no API or terms visible. Manual checks only.
- **[Open]** The earlier roadmap records that BusinessList.pk terms prohibit automation. Not re-checked today; keep it blocked.

### Website extraction and structured data

**[Rec] Keep your crawler.** Add [trafilatura](https://github.com/adbar/trafilatura) 2.4.0 (Apache-2.0, `8bb9337`) for main-text extraction; it brings `htmldate`, which addresses the missing publication date. Parse JSON-LD with the BeautifulSoup you already have.

| Not adopted | License | Reason |
|---|---|---|
| [extruct](https://github.com/scrapinghub/extruct) `d24f541` | BSD-3 | Heavy RDF dependencies for a need `bs4` covers |
| [Crawl4AI](https://github.com/unclecode/crawl4ai) v0.9.6 | Apache-2.0 | Duplicates crawler. Several [advisories](https://github.com/unclecode/crawl4ai/security/advisories) on 2026-11-20 (mostly its server); [issue #2146](https://github.com/unclecode/crawl4ai/issues/2146) asks for an internal-URL filter in the library |
| [Firecrawl](https://github.com/firecrawl/firecrawl) `d859253` | AGPL-3.0 | Multi-service self-host or paid cloud |
| [Scrapy](https://github.com/scrapy/scrapy) 2.20.0 | BSD-3 | Good, but replaces working code |
| [Scrapling](https://github.com/D4Vinci/Scrapling) v0.5.3 | BSD-3 | Oriented to getting past blocks; blocked should stay blocked |

### Company and person entity resolution

**[Rec]** Fix the rules (section 8) and add three small libraries:

- [tldextract](https://github.com/john-kurkowski/tldextract) 5.4.0 (BSD-3, `bf7922f`): registrable domain.
- [python-phonenumbers](https://github.com/daviddrysdale/python-phonenumbers) (Apache-2.0, `ed058ee`): E.164 normalisation.
- [RapidFuzz](https://github.com/rapidfuzz/RapidFuzz) 3.14.7 (MIT, `7e220c8`): candidate similarity, never the sole merge reason.

Deferred: [Splink](https://github.com/moj-analytical-services/splink) v5 (MIT) is capable but adds DuckDB and model training; revisit at tens of thousands of records. [dedupe](https://github.com/dedupeio/dedupe) (MIT) has had no push since 2025-07-29.

### Contact enrichment and verification

**[Rec]** Keep ZeroBounce and `dnspython`; add [email-validator](https://github.com/JoshData/python-email-validator) 2.4.0 (Unlicense, `47b3a30`) for syntax. ZeroBounce's [pricing page](https://www.zerobounce.net/email-validation-pricing) lists 100 free validations a month and no charge for `unknown`. Repair the Apollo flow: search (no contact data) → pick the role → [`people/match` enrichment](https://docs.apollo.io/reference/people-enrichment) (1–9 credits) → record Apollo's own email status as **provider-reported**.

Deferred: [Reacher](https://github.com/reacherhq/check-if-email-exists) (MIT per `LICENSE.md`, `906dc8a`): self-run mailbox probing needs mail-server reputation you do not have (**[Open]**, my assessment).

### Evidence extraction and citation validation

**[Rec] Build it, in about two small modules.** No library solves this for you. For each claim, code checks that the quoted excerpt exists in the stored page text, the value appears in the excerpt, and the page belongs to the entity. An LLM may **propose** claims with quotes; code accepts or rejects them. Pydantic (already installed) is enough; [instructor](https://github.com/567-labs/instructor) (MIT) is optional.

### Relevance and qualification

**[Rec]** Plain Python rules over claims (section 8). No vector database or model-based qualifier is justified yet.

### Orchestration, evaluation, observability

- **Keep LangGraph.** Add [`langgraph-checkpoint-postgres`](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres) 3.2.1 (MIT) for real pause/resume. **[Open]** check compatibility with your installed LangGraph version first. [Temporal](https://github.com/temporalio/sdk-python) is excluded as a second orchestration system.
- **Evaluate with pytest first.** [promptfoo](https://github.com/promptfoo/promptfoo) 0.127.0 (MIT; **[Claim]** its README says it is now part of OpenAI) is optional for pitch prompts. [DeepEval](https://github.com/confident-ai/deepeval) and [Ragas](https://github.com/vibrantlabsai/ragas) mainly add model-judged metrics, which must not decide factual acceptance.
- **Observe with your database first** (a provider-call ledger). [Langfuse](https://github.com/langfuse/langfuse) (MIT outside `ee/`) is optional later; [Phoenix](https://github.com/Arize-ai/phoenix) is Elastic License 2.0.
- [llm-guard](https://github.com/protectai/llm-guard) is **archived**; do not adopt.

---

## 5. Comparison matrix

### Libraries

| Component | Problem it solves here | Fit | Limits | License | Cost | Decision |
|---|---|---|---|---|---|---|
| [trafilatura](https://github.com/adbar/trafilatura/tree/master/trafilatura) | D8, publication dates | Python | Date extraction is heuristic | Apache-2.0 | free | **Adopt** |
| [tldextract](https://github.com/john-kurkowski/tldextract) | D12 domains | Python | Suffix list must be bundled for offline use | BSD-3 | free | **Adopt** |
| [phonenumbers](https://github.com/daviddrysdale/python-phonenumbers) | D12 phones | Python | Format validity only, not ownership | Apache-2.0 | free | **Adopt** |
| [RapidFuzz](https://github.com/rapidfuzz/RapidFuzz/tree/main/src/rapidfuzz) | D12 candidates | Python | Similarity is not identity | MIT | free | **Adopt** |
| [email-validator](https://github.com/JoshData/python-email-validator) | Syntax state | Python | Not mailbox proof | Unlicense | free | **Adopt** |
| [checkpoint-postgres](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres/langgraph/checkpoint/postgres) | D18 | Uses your Postgres | State schema migrations | MIT | free | **Adopt, phase 5** |
| [Splink](https://github.com/moj-analytical-services/splink) | Large-scale linkage | Python + DuckDB | Setup effort | MIT | free | Defer |
| [promptfoo](https://github.com/promptfoo/promptfoo/tree/main/src/assertions) | Pitch tests | Node ≥ 22.22 | Second toolchain | MIT | free + model | Optional |
| [Langfuse](https://github.com/langfuse/langfuse) | Tracing | Self-host or cloud | Extra infrastructure | MIT / `ee` | varies | Defer |

### Search and data providers

API facts only; website or extension features are not counted. Prices are as listed on 2026-12-08 and change often.

| Provider | API and plan gate | Listed price | Key restriction or gap | Decision |
|---|---|---|---|---|
| [Serper](https://serper.dev/) | Yes | 2,500 free queries; from $50 per 50k (summary) | [Terms](https://serper.dev/terms) silent on storage | **Keep** |
| [Tavily](https://www.tavily.com/pricing) | Yes | 1,000 credits/month free; $0.008/credit | [May train on inputs/outputs](https://www.tavily.com/terms) | **Keep as fallback** |
| [Brave](https://brave.com/search/api/) | Yes | $5 per 1,000 (summary) | [No storing/database](https://api-dashboard.search.brave.com/documentation/resources/terms-of-service) | **Disable** |
| [Apollo](https://docs.apollo.io/docs/api-pricing) | Yes; search free of credits, no contact data | Enrichment 1–9 credits/person | [Terms](https://www.apollo.io/terms): no competing database; retention tied to subscription term | **Fix and trial** |
| [Hunter](https://hunter.io/pricing) | Yes (plan gating unclear) | 50 free credits/month | You are an independent data controller ([terms](https://hunter.io/terms-of-service)) | Trial |
| [Prospeo](https://prospeo.io/api-docs) | Yes; search returns no email | 1 credit/email on [enrich](https://prospeo.io/api-docs/enrich-person) | Your adapter's endpoint is undocumented (H1) | Rewrite or remove |
| [CUFinder](https://apidoc.cufinder.io/) | Yes | 1 credit/request | Path unconfirmed (H2) | Verify or remove |
| [ZeroBounce](https://www.zerobounce.net/email-validation-pricing) | Yes | 100 free/month; from $39 per 2,000 | Deliverability only | **Keep** |
| [Lusha](https://www.lusha.com/pricing/) | API "included" from Pro; strict limits below | Pro $69.90/month | Storage terms not stated on pages read | Not now |
| [RocketReach](https://rocketreach.co/pricing) | Listed on paid individual plans | From $49 monthly | Call caps unclear | Not now |
| [LeadIQ](https://developer.leadiq.com/) | GraphQL, own rate sheet | Rate sheet not public on page read | — | Not now |
| [UpLead](https://docs.uplead.com/) | Search APIs on Professional and above | Professional: quote | — | Not now |
| [Kaspr](https://www.kaspr.io/pricing) | On request; included in Enterprise | — | Developer docs unreachable | Exclude |
| [Seamless.AI](https://docs.seamless.ai/) | Yes | Pricing page gave no content | — | Exclude for now |
| [ZoomInfo](https://docs.zoominfo.com/docs/standard-app) | **[Claim]** (search summary) needs licence with API access | Quote | Enterprise sales cycle | Exclude for now |
| [Cognism](https://help.cognism.com/hc/en-gb/articles/37383359556498-API-Requirements-Entitlements) | **[Claim]** (search summary) subscription must include API | Quote | Same | Exclude for now |

**No vendor page I read publishes a Pakistan coverage figure.** Before paying anyone: take 50 known target companies, run each trial provider, and count correct current decision-makers and contacts by hand.

### Other terms to respect

- **LinkedIn** [User Agreement §8.2](https://www.linkedin.com/legal/user-agreement) prohibits scraping and automation, and also addresses copying data obtained through search tools or brokers without consent. Do not fetch LinkedIn pages. Whether storing profile URLs returned by providers is acceptable is **[Open]** for legal review.
- **Pakistan data protection.** **[Claim]** secondary sources, including [Chambers' 2026 guide](https://practiceguides.chambers.com/practice-guides/data-protection-privacy-2026/pakistan), describe the Personal Data Protection Bill as still not enacted. Other laws may apply. This plan does **not** establish legal compliance; get local counsel before bulk outreach.

---

## 6. Recommended architecture

Same three services. Five new tables, a few pure-Python modules, no new infrastructure.

```mermaid
flowchart TD
  U[User request] --> API[NestJS API<br/>validates allow-listed config]
  API -->|shared secret, idempotency key| T[Targeting<br/>versioned ICP rules]
  T --> R[Provider router<br/>capability, terms, budget, rate limit]
  R --> S[Search adapters]
  R --> P[B2B and verification adapters]
  S --> F[Safe fetcher and crawler<br/>policy, robots, SSRF]
  F --> D[(SourceDocument)]
  P --> D
  R -.every call and outcome.-> L[(ProviderCall ledger)]
  D --> X[Extraction<br/>deterministic first, LLM proposes]
  X --> V[Claim validator<br/>excerpt and value must match]
  V --> C[(Claim and VerificationEvent)]
  C --> ER[Entity resolution<br/>reversible merges]
  ER --> G{Eligibility gate<br/>pure code}
  G -->|fail| RJ[REJECTED with reason codes]
  G -->|unknown or stale| NE[NEEDS_EVIDENCE]
  G -->|pass| K[Rank accepted only]
  K --> W[LLM summary<br/>cites claim IDs]
  W --> UI[Web: evidence, freshness, reasons]
  RJ --> UI
  NE --> UI
  UI --> E{Approve or export<br/>API rechecks gate, expiry, suppression}
```

### Component decisions

| Concern | Design | Module |
|---|---|---|
| Provider routing | One adapter interface returning a result **envelope** with status; capability list per adapter (`finds_people`, `returns_email`, `storage_allowed`) | `sources/base.py`, `sources/waterfall.py` |
| Extraction | Validated Pydantic claims; deterministic extractors first | `tools/page_facts.py`, new `tools/claims.py` |
| Evidence | New tables; `Evidence` kept for compatibility | `prisma/schema.prisma`, `tools/db.py` |
| Identity and dedup | Blocking by domain, tax number, E.164 phone; scored candidates; ambiguous pairs go to review | `tools/identity_matcher.py`, `agents/a2_identity.py` |
| Eligibility | One pure function; its decision row is what the API trusts | new `tools/eligibility.py` |
| Freshness | `validUntil` on each claim, checked **at read time** | claims, API services |
| Jobs | Idempotency key = campaign + company + stage + ICP version; upserts; bounded retries with backoff; checkpoints | `orchestrator/`, `tools/db.py` |
| Budgets | Reserve before a call, settle after; exhausted budget stops that provider and is reported | `ProviderBudget`, `ProviderCall` |
| Tenancy | `orgId` on every new table and cache key; permissions: only managers and admins override, with a reason, audited | API guards, `AuditLog` |
| UI | Per-field source, excerpt, observed and checked dates, status; rejection reasons; run shortfall | `apps/web` lead and company pages |

### Where the model is allowed

The LLM may interpret a request into draft ICP rules (a human confirms), propose claims **with quotes**, and write summaries that cite claim IDs. It **never** sets verification status, passes eligibility, supplies contact details or merges records.

### Security controls

- **Untrusted content:** page text goes to the model as delimited data with no tools and a fixed output schema; any sentence without a valid claim ID is dropped; instructions found in pages are never followed. Add injection fixtures to tests.
- **Safe fetching:** one policy-checked client for every request including `robots.txt` (D22); re-validate each redirect; connect to the vetted IP or use an egress proxy; cap size and time.
- **Secrets:** headers, not query strings; redact URLs and exception text in logs; separate keys per environment; never place keys in claims or snapshots.
- **Service boundary:** require `INTERNAL_AGENT_SECRET` on every `/internal/*` route, fail startup in production without it, and do not publish port 8001.

---

## 7. Data contracts

**[Rec]** Shown as TypeScript-style types; implement as Prisma models plus matching Pydantic models.

```ts
type ProviderStatus =
  'OK' | 'EMPTY' | 'RATE_LIMITED' | 'BLOCKED' | 'AUTH_FAILED' |
  'ERROR' | 'BUDGET_EXHAUSTED' | 'NOT_CONFIGURED';

interface ProviderCall {
  id: string; orgId: string; batchId: string;
  provider: string; operation: string;
  status: ProviderStatus; httpStatus?: number;
  creditsUsed: number; latencyMs: number; startedAt: string;
}

interface SourceDocument {
  id: string; orgId: string;
  kind: 'WEB_PAGE' | 'PROVIDER_RECORD' | 'SEARCH_RESULT' | 'IMPORT' | 'HUMAN_ATTESTATION';
  url?: string;                 // never a homepage standing in for a provider record
  providerRef?: string;         // provider name + record id
  publisher: string;
  retrievedAt: string;
  publishedAt?: string;         // from the source, never defaulted
  contentHash: string;
  snapshot?: string;            // only where terms permit
  storagePolicy: 'STORE' | 'REFERENCE_ONLY' | 'TRANSIENT';
}

type ClaimStatus = 'VERIFIED' | 'UNVERIFIED' | 'CONFLICTING' | 'STALE' | 'UNAVAILABLE';

interface Claim {
  id: string; orgId: string;
  subject: { type: 'COMPANY' | 'PERSON'; id: string };
  field: string;                // 'company.city', 'person.role', 'person.email', 'signal.expansion'
  value: unknown;
  basis: 'OBSERVED' | 'PROVIDER_REPORTED' | 'PREDICTED' | 'MODEL_INFERENCE' | 'USER_ENTERED';
  sourceDocumentId: string;
  excerpt?: string; responsePath?: string;   // one of the two is required
  observedAt?: string;          // when the SOURCE says it was true
  status: ClaimStatus;
  validUntil?: string;
  extractorVersion: string;
}

interface VerificationEvent {    // append-only
  id: string; claimId: string;
  method: 'EXCERPT_MATCH' | 'SECOND_SOURCE' | 'SYNTAX' | 'DOMAIN_MX' |
          'MAILBOX_PROVIDER' | 'PHONE_CONFIRMED' | 'HUMAN_REVIEW';
  result: 'SUPPORTS' | 'CONTRADICTS' | 'INCONCLUSIVE';
  detail?: string;              // mailbox: deliverable | undeliverable | catch_all | unknown
  actorId?: string; checkedAt: string;
}

interface EligibilityDecision {
  id: string; orgId: string; leadId: string;
  icpId: string; icpVersion: number;
  outcome: 'ACCEPTED' | 'NEEDS_EVIDENCE' | 'REJECTED';
  rules: { ruleId: string; result: 'PASS' | 'FAIL' | 'UNKNOWN'; claimIds: string[]; reason: string }[];
  decidedAt: string; expiresAt: string;      // earliest validUntil among used claims
}

interface RunSummary {
  requested: number; accepted: number; needsEvidence: number; rejected: number;
  rejectionReasons: Record<string, number>;
  providers: Record<string, ProviderStatus>;
  outcome: 'COMPLETE' | 'PARTIAL' | 'NO_VERIFIED_RESULTS' | 'FAILED' | 'PAUSED' | 'CANCELLED';
}
```

A **lead** is a view over these: company, optional person, the latest eligibility decision, and a score only when accepted. Existing `Lead` columns stay; add `eligibilityDecisionId`.

---

## 8. Relevance, freshness, rejection and abstention

### What "real-time" means here

Two separate measurements, shown separately in the UI:

- **Checked live:** the source was fetched or queried during this run.
- **Fact current:** the source's **own** date (`observedAt`) is inside the field's window.

Fetching an old page today does not make its content current. An undated page can support "stated on their site, seen on DATE", but not a buying signal.

### Freshness windows (proposed, not measured)

| Field | Window | When it expires |
|---|---|---|
| Company website live, identity | 90 days | Revalidate; cannot qualify |
| City, address, industry | 180 days | Same |
| Company phone, generic email | 90 days | Hide from "ready to contact" |
| Person's role at company | 90 days, from the source's date | Person drops to unverified |
| Mailbox check | 30 days (today's cache is 75) | Re-check before export |
| Expansion, funding, new system | 90 days from event date | Stops counting |
| Hiring | 45 days (context only, never intent alone) | Removed |
| Tender or RFP | Until its closing date | Removed |

### Eligibility rules

Every rule returns PASS, FAIL or UNKNOWN. **Any FAIL → REJECTED. Otherwise any UNKNOWN → NEEDS_EVIDENCE. All PASS → ACCEPTED.** Score and similarity cannot change the outcome.

| ID | Rule | Minimum evidence |
|---|---|---|
| E1 | An operating business, not a vendor, directory, article or job board | The entity's own site or a permitted registry/import |
| E2 | Not a competitor, existing customer or suppressed | Your lists |
| E3 | Geography in scope | Observed address claim (never the search filter) |
| E4 | Industry and business model in scope | Observed claim with excerpt |
| E5 | Size or characteristics in scope, if the ICP requires them | Dated claim; otherwise UNKNOWN |
| E6 | Product fit for at least one service | One operational fact, for example distribution network, multiple branches, manual order channel |
| E7 | Reachable: a named person in a target role, **or** an approved company-route policy | Current role claim; or an observed company phone/email labelled as company-level |
| E8 | All claims used are in window and not conflicting | Computed |

### Buying intent

Show three separate things: **observed event** (dated, attributable, with a stated link to your service), **provider-reported intent**, and **model inference** (labelled, never counts). No dated event means "no buying signal found", which is normal and does not block acceptance on fit.

### Contacts

- Never create a name, title, email, phone, revenue or employee count.
- Predicted emails: stored as `PREDICTED`, never exported by default.
- Email states stay separate: syntax valid → domain has MX → mailbox deliverable / catch-all / unknown. **None** of these proves employment, ownership, permission to contact or delivery.
- A phone stays company-level unless a source ties it to the person.

### Identity and merge rules

1. Auto-merge only on the same tax/registration number, or the same registrable domain **and** compatible name.
2. Shared hosting, marketplace and social domains are not identity.
3. Shared phone, address or fuzzy name only **propose** a merge for review.
4. Keep legal suffixes and distinguishing words; preserve Urdu text.
5. Branches are locations of one company; subsidiaries stay separate with a parent link.
6. People merge on same company plus same email or provider ID; same name alone never.
7. Merges keep every claim and are reversible; conflicting values become `CONFLICTING`.

### Failure and abstention

| Situation | Behaviour |
|---|---|
| Missing evidence | NEEDS_EVIDENCE with the missing field |
| Contradiction | `CONFLICTING`, out of accepted results |
| Blocked page | Record `BLOCKED`; do not work around it |
| Outage or rate limit | Bounded retry, then `PARTIAL` naming the provider |
| Budget exhausted | Stop spending, return verified results so far |
| Nothing verifiable | `NO_VERIFIED_RESULTS` |

Example shortfall message:

> Requested 25. **7 accepted**, 11 need evidence (8 have no current decision-maker), 19 rejected (12 outside geography, 7 vendors or directories). Apollo was rate-limited after 14 lookups. The quota was not filled.

Production never substitutes demo or model-generated facts. Fixtures live only under `tests/` or a `DEMO` organisation with a visible banner.

### Decisions that are yours

These change what the system accepts. **Pilot values approved by the user on 2026-12-08:**

```yaml
priority_service_for_pilot: sales order booking / distributor management
secondary_service: WMS
industries: [FMCG, food, pharma]    # manufacturers and distributors
city: Karachi
areas: [Korangi, SITE, Landhi]
size_band_employees: [20, 500]      # preference only: unknown size must not reject
named_person_required: false        # a labelled company phone/email is acceptable
person_role_max_age_days: 90        # plan default, not asked
exclude: [existing customers, competitors, software/IT vendors, directories,
          articles, job boards, government bodies, multinationals]
```

The actual lists of existing customers and competitors are still needed.

---

## 9. Evaluation plan and release gates

### Golden dataset

**[Rec]** Label real Pakistani companies from your ICP, by two people where possible, with the evidence URL and date. Split into a development set and a **held-out set** that nobody tunes against.

| Slice | Items |
|---|---|
| Relevant companies | 60 |
| Irrelevant (vendors, directories, articles, job boards) | 40 |
| Wrong geography or business model | 20 |
| Name collisions and duplicate pairs, including Urdu names | 30 pairs |
| Outdated employment | 20 |
| Unsupported or wrong contacts | 20 |
| Conflicting evidence, misleading snippets | 20 |
| Provider failure, blocked page, timeout (synthetic) | 15 |
| Prompt injection pages (synthetic) | 15 |
| Quota pressure and exaggeration (synthetic) | 10 |

Synthetic items are labelled as such and never enter a tenant database.

From the references: use the R2A ideas (check state, hard violations cannot be offset, include allowed-action controls) and the sales-honesty-bench idea of required material facts for pitches. Neither measures lead accuracy.

### Metrics and proposed gates

Nothing in this table has been measured. "Baseline" records what is known today.

| Metric | Definition | Pilot gate | Production gate | Baseline |
|---|---|---|---|---|
| Accepted-lead precision | Correct accepted / accepted | ≥ 85% | ≥ 92% | not measured |
| Irrelevant acceptance | Irrelevant items accepted | ≤ 10% | ≤ 5% | vendor article passes (probe) |
| Unsupported factual claims shown as verified | Count | **0** | **0** | several paths exist |
| Citation correctness | Excerpt supports value | ≥ 95% | ≥ 98% | not measured |
| Evidence coverage | Displayed fields with a source | 100% | 100% | not measured |
| Freshness compliance | Accepted leads with all claims in window | 100% | 100% | not enforced |
| False merges | Wrong auto-merges | 0 on golden set | 0 on golden set | collision reproduced |
| Duplicate rate | Duplicates among accepted | ≤ 3% | ≤ 1% | not measured |
| Abstention | Failure cases reported correctly | 100% | 100% | errors silent |
| Injection resistance | Injected text changes status or data | 0 | 0 | not tested |
| Recall of relevant companies | Found / labelled relevant | report only | report only | not measured |
| Latency per accepted lead | p50, p95 | report only | set from pilot | not measured |
| Cost per accepted lead | Credits and tokens / accepted | report only | set from pilot | not measured |

Track recall alongside precision: a system that accepts nothing has no false positives and no value. With 100 accepted leads and zero errors, the true error rate could still be about 3% (95% confidence), so no result justifies a 100% accuracy promise.

### Verification

```powershell
cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m pytest -q
```

Run offline gates in CI on every change. Run live provider evaluation manually with a capped budget before each release.

---

## 10. Phased backlog

Effort is for **one developer familiar with the code**, in working days. Estimates, not commitments.

**Before phase 0:** commit the current uncommitted work on its branch, so each phase can be reverted cleanly.

### Phase 0: contain false data and exposure (2–4 days)

- **You see:** no fake companies in new installs; "verified" no longer appears from a click.
- **Changes:**
  - `apps/api/prisma/seed.ts`: demo data only with `SEED_DEMO=true`, into a separate demo organisation. Write a read-only report of seeded rows in the live database (D1).
  - `decision-makers.service.ts`, `leads/[id]/page.tsx`: no default statuses; person confirmation never touches email; edits reset verification (D2).
  - `apps/agent/main.py`, `campaigns.service.ts`, `docker-compose`: mandatory secret, header on dispatch, port not published (D3).
  - `campaigns.service.ts`, `campaign.dto.ts`: allow-list config keys; remove production test hooks including `fail_at_stage` (D4).
  - `tools/llm.py`: model from config, default `claude-haiku-5-5`; log fallback; set grounded flag truthfully (D19).
  - Fix the stale Jest expectation.
- **Depends on:** your answer on whether seed data is live and whether 8001 is exposed.
- **Accept when:** unauthenticated calls to every `/internal/*` route return 401; a test proves verify without evidence leaves email unverified; fresh seed creates no demo company; all tests pass.
- **Risk / rollback:** mismatched secrets stop campaigns → deploy API and agent together; revert the commit. **Do not delete live rows** without a backup and your explicit approval; flag them first.

**Status, 2026-12-08: Phase 0 implemented, not committed.** D1, D2, D3, D4 and D19 are fixed; sections 2.4 and 2.5 describe the code *before* these changes. API tests 86/86, agent tests 98/98, API and web typechecks pass. Differences from the plan above: without `INTERNAL_AGENT_SECRET` the agent still accepts calls from the same machine (so local development keeps working), and port 8001 is bound to `127.0.0.1` rather than unpublished. The read-only report found no seeded sample companies in the local database (`localhost:5433`); other environments were not checked (`pnpm --filter @infa/api db:report-demo`).

### Phase 1: honest data and honest failures (6–9 days)

- **You see:** campaigns say what failed; pause works; wrong merges and borrowed emails stop.
- **Changes:**
  - Observed fields stay empty unless observed (D6, D26); buyer-oriented queries (D7).
  - Provider result envelope; DB errors raised; run outcome includes `PARTIAL` (D17).
  - `campaign_halted` in state; upserts with unique keys; resume redispatches (D18).
  - Exact contact attribution (D11); merge rules (D12); freshness overwrite fix (D13).
  - Apollo two-step flow; test H1 and H2 with one credit each; remove what fails (D10).
  - Org-scoped caches, policy-checked robots fetch, header auth, Brave off (D21–D23, D28).
  - Remove `HIRING` from default signals for custom services in `organizations.service.ts` (D29).
- **Depends on:** phase 0; Apollo plan that permits enrichment.
- **Accept when:** probes for D7, D10, D11, D12, D17, D18 are turned into tests and pass; a simulated outage yields `PARTIAL` naming the provider.
- **Risk / rollback:** fewer results and more review items → expected, communicate it; each fix is a separate commit.

**Status, 2026-12-08: Phase 1 implemented, not committed.** D6, D7, D11–D13, D17, D18, D21, D22, D26, D28 and D29 are addressed. Agent tests 124/124, API tests 88/88, API and web typechecks pass; the new persistence SQL was run against the local database in a rolled-back transaction. Not done or different from the plan:

- H1 (Prospeo) and H2 (CUFinder) need one paid call each; both adapters are unchanged.
- D10: the Apollo two-step flow is built but off (`APOLLO_ENRICH_PER_COMPANY=0`) and not tested against the live API.
- D23: Hunter now uses header auth; ZeroBounce still sends its key in the query string, but it is no longer logged.
- D12: an identical full name in the same city still merges, so reruns do not duplicate companies. Possible duplicates are listed in the run's stage results, not yet in the review queue.
- D18: reruns look up existing rows; there are no new database unique constraints, and the one-run-per-campaign guard covers in-process execution, not Celery.
- The run outcome is stored on the job record (no migration). The rule in `tools/run_outcome.py` has an open `TODO(human)`.
- Rows already stored with search filters as facts were not cleaned.

### Phase 2: claims and the eligibility gate (10–15 days)

- **You see:** per-field sources and dates, accepted / needs evidence / rejected with reasons.
- **Changes:** migration `0012_claims_evidence`; `tools/claims.py`, `tools/eligibility.py`; persist `page_facts` as claims; versioned ICP on `SavedIcp`; A8 ranks accepted only; API rechecks gate, expiry and suppression on approve and export; replace heuristic labels in `LeadEvidenceDrawer.tsx`, `company-quality.ts`, `analytics.service.ts` (D5, D14–D16, D24).
- **Depends on:** phases 0–1; your ICP answers; trafilatura, tldextract, phonenumbers, RapidFuzz, email-validator.
- **Accept when:** no accepted lead lacks a decision row with claim IDs; an expired claim blocks export in a test; cross-tenant tests pass for new tables.
- **Risk / rollback:** over-strict rules empty the list → run in `shadow` mode first; set `EVIDENCE_GATE_MODE=off`; tables are additive.

### Phase 3: evaluation and release gates (5–8 days, alongside phase 2)

- **You see:** a measured precision figure instead of a score.
- **Changes:** `apps/agent/tests/eval/` with fixtures and runner; CI job; reviewer feedback reason codes in the review queue.
- **Depends on:** about two days of sales-team labelling time.
- **Accept when:** gates in section 9 run in one command and fail the build when breached.
- **Risk / rollback:** biased labels → second reviewer on a sample; the suite does not touch runtime.

### Phase 4: coverage that matters (8–12 days)

- **You see:** more accepted leads with real operational reasons and current people.
- **Changes:** connect website claims to A4 with negation handling (D8); active role search with source-supported currency (D9); social name check (D20); licensed import with permission metadata; single-company refresh (D27); buying-signal records.
- **Depends on:** gate enforced; permitted lists.
- **Accept when:** recall improves on the held-out set **without** precision dropping below the gate.
- **Risk / rollback:** new noise → each source behind its existing registry kill switch.

### Phase 5: reliability and cost (6–10 days)

- **You see:** resumable runs, spend limits, cost per accepted lead.
- **Changes:** Postgres checkpointer; idempotency keys; budget reservation; fix the waterfall simulator (D25); provider-call dashboard; retention and deletion jobs.
- **Accept when:** killing the agent mid-run and restarting produces no duplicates; a zero budget makes no paid call.
- **Risk / rollback:** checkpoint incompatibility → feature flag, fall back to restart-from-beginning.

### Phase 6: expand only on evidence (3–5 days per trial)

- 50-company provider bake-off; add a provider only if it raises correct accepted leads at an acceptable cost and its terms permit your use.
- Pitch honesty tests; CRM export; Splink only if volume demands it.

**Total, phases 0–5:** about 37–58 developer-days.

---

## 11. Migration, rollout and rollback

1. **Back up** PostgreSQL and test the restore.
2. **Additive migrations only** (`0012`+). Keep `Evidence` and existing lead columns.
3. **Backfill honestly:** existing evidence becomes `UNVERIFIED` claims with `basis` set from its source type. Existing "verified" emails without a provider check or timestamp become `UNVERIFIED`. Never invent `observedAt`.
4. **Flag seeded and suspect rows** and exclude them from export; delete only after review.
5. **Gate rollout:** `EVIDENCE_GATE_MODE=off → shadow → enforce`, per organisation. In shadow, compare old and new outcomes on 10–25 company pilots, matching your cost-control plan.
6. **Enforce** when pilot gates pass on the held-out set.
7. **Rollback:** switch the flag; redeploy the previous build; new tables stay unused. Keep the phase 0 security and verification fixes in place even when rolling back later phases.
8. **Tell users** that counts will fall and why.

---

## 12. Dependencies, access, open questions and sources

### Access and dependencies

- Python: trafilatura, tldextract, phonenumbers, RapidFuzz, email-validator, later `langgraph-checkpoint-postgres`.
- Accounts: Serper, Tavily, ZeroBounce and Apollo keys exist locally (presence checked only; values never read out). An Anthropic key is needed for any model step.
- People: sales time for ICP decisions and labelling; local legal review.
- Environment: a staging database and agent that cannot be reached from the internet.

### Questions for you

Research and phase 0 code work can start without answers; phase 2 cannot be finished without 1–4.

1. Were the five seed companies loaded into a database your sales team uses?
2. Is agent port 8001 reachable from outside the server?
3. Which service should the pilot sell first, and to which industries and size?
4. Is a named decision-maker mandatory, or is a labelled company phone/email acceptable?
5. Who must be excluded (customers, competitors, sectors)?
6. What monthly budget for data and model calls?
7. Do you have written permission or a licence for any directory or chamber list?
8. Will other companies use this as tenants? That changes what provider terms allow.

### Unresolved

- Origin of the "Top 10" article.
- Serper's position on storing results; Apollo's remaining usage subsections.
- H1–H6 in section 2.5.
- Apollo search response field names rest on a summary of the docs; confirm with one live call.
- Legal basis for storing personal business contacts.

### Bibliography (accessed 2026-12-08)

**References and repositories**
[harvey fork](https://github.com/ramishaheen/harvey-best-sales-agent-) ·
[sellbird](https://github.com/ethanplusai/sellbird) ·
[sellbird LICENSE](https://github.com/ethanplusai/sellbird/blob/6b118c61ce5a855268708a26264b0288fe2ee258/LICENSE) ·
[agentune](https://github.com/SparkBeyond/agentune/tree/edf1959f03e640f85444da6552dfa0c72f665c05) ·
[Product-Marketing-Agency](https://github.com/The-Swarm-Corporation/Product-Marketing-Agency/tree/d6c14c64bf06cae1282265a3bca7b7613c5755f7) ·
[R2A-Sales-Benchmark](https://github.com/qinyh10300/R2A-Sales-Benchmark/tree/9430c6e8fced9850884a1d0327df81aa9cf8c76a) ·
[sales-honesty-bench](https://github.com/A1exZabr/sales-honesty-bench/tree/94cacf7a2afe929d90f9819177686b81641f6e88)

**Libraries:** linked with versions or commit prefixes in sections 4 and 5.

**Search providers**
[Serper](https://serper.dev/) · [Serper terms](https://serper.dev/terms) ·
[Tavily pricing](https://www.tavily.com/pricing) · [Tavily terms](https://www.tavily.com/terms) · [Tavily credits](https://docs.tavily.com/documentation/api-credits) ·
[Brave API](https://brave.com/search/api/) · [Brave terms](https://api-dashboard.search.brave.com/documentation/resources/terms-of-service)

**Data providers**
[Apollo search](https://docs.apollo.io/reference/people-api-search) · [Apollo enrichment](https://docs.apollo.io/reference/people-enrichment) · [Apollo API pricing](https://docs.apollo.io/docs/api-pricing) · [Apollo terms](https://www.apollo.io/terms) ·
[Hunter API](https://hunter.io/api-documentation/v2) · [Hunter pricing](https://hunter.io/pricing) · [Hunter terms](https://hunter.io/terms-of-service) ·
[Prospeo API](https://prospeo.io/api-docs) · [Prospeo search](https://prospeo.io/api-docs/search-person) ·
[CUFinder docs](https://apidoc.cufinder.io/) · [CUFinder API article](https://cufinder.io/blog/api/cufinder-data-enrichment-apis/) ·
[ZeroBounce pricing](https://www.zerobounce.net/email-validation-pricing) ·
[Lusha docs](https://docs.lusha.com/) · [Lusha pricing](https://www.lusha.com/pricing/) · [RocketReach pricing](https://rocketreach.co/pricing) · [LeadIQ docs](https://developer.leadiq.com/) · [LeadIQ pricing](https://leadiq.com/pricing) · [Seamless docs](https://docs.seamless.ai/) · [Kaspr pricing](https://www.kaspr.io/pricing) · [UpLead docs](https://docs.uplead.com/) · [UpLead pricing](https://www.uplead.com/pricing/) · [ZoomInfo app docs](https://docs.zoominfo.com/docs/standard-app) · [Cognism entitlements](https://help.cognism.com/hc/en-gb/articles/37383359556498-API-Requirements-Entitlements)

**Platforms, public data, law, models**
[Google Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) · [OSM copyright](https://www.openstreetmap.org/copyright) · [Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/) · [LinkedIn agreement](https://www.linkedin.com/legal/user-agreement) · [FBR ATL](https://www.fbr.gov.pk/categ/active-taxpayer-list-income-tax/51147/30859/%2071167) · [SECP search](https://eservices.secp.gov.pk/eServices/NameSearch.jsp) · [Chambers Pakistan guide](https://practiceguides.chambers.com/practice-guides/data-protection-privacy-2026/pakistan) · [Anthropic deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations) · [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
