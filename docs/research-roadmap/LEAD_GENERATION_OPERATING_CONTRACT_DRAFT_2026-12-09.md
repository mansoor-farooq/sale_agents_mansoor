# Lead Generation Operating Contract (Draft)

**Status:** Working agreement for owner review; not a legal vendor contract.

**CRM decision:** Use the existing custom CRM, as confirmed by the owner.

**Hosting decision:** No separate CRM purchase, CRM hosting, or VPS deployment is
needed for the current local research phase. The owner already has the custom CRM
and VPS capacity for a later deployment if/when requested.

**Date:** 2026-12-09

## 1. Purpose

Build a low-cost, fast lead-research flow that gives salespeople a small number of
useful, reviewable company records instead of a large list of weak matches. The
system must show where each material fact came from, what remains unknown, what
it cost to research, and when a person reviewed it.

The current repository contains a FastAPI agent service, a NestJS API, and a
Next.js interface. It is not currently a Flask application: see
[`apps/agent/main.py`](../../apps/agent/main.py) and
[`apps/api/src/main.ts`](../../apps/api/src/main.ts). Keep the current custom CRM
as the system of record for the pilot; do not add a second CRM or subscription.

This contract defines how the owner, the research system, and the human reviewer
work together. It does not authorize automatic outreach, a provider purchase,
unbounded paid searches, production enforcement, or a claim that 99% accuracy has
been achieved.

### Objective boundary

The only prospecting objective is to find operating companies with evidence of a
need that one of **InfoTech Solutions' owner-approved products** can address, then
prepare a grounded pitch for that product. The system must not search for jobs,
job seekers, candidates, or job listings. Job boards, job posts, and hiring
signals are outside this workflow; they are neither targets nor need signals.

Do not treat a software vendor, consultant, service provider, article, directory,
or company mentioning a keyword as a buyer by default. Product names,
capabilities, buying problems, and allowed claims must come from the owner's
product brief; they are not inferred from competitor pages or model output.

### Genuine-lead gate

The system must not mark a record `APPROVED` or ready to pitch unless a reviewer
can verify that the company exists, is a plausible buyer for a named InfoTech
product, and has source-backed evidence for the relevant need. Candidates with
missing, conflicting, or stale evidence remain in review or are rejected. This
sets a strict bar for every approved record; it does not promise that web research
can prove an absolute 100% factual accuracy rate.

## 2. Shared operating rules

1. **The owner defines truth about the offer and target.** The owner supplies the
   products, real capabilities, customer examples that may be shared, target
   industries/territories/company sizes/roles, and customer/competitor/exclusion
   lists. The system does not infer these from search filters or model output.
2. **Evidence travels with the fact.** Every material company, signal, and person
   claim must retain a source URL, source type, excerpt or response path, basis,
   and the source's observation date when available. Fetch time is recorded
   separately from source observation time.
3. **Unknown stays unknown.** Missing data is blank or `UNKNOWN`; provider failure
   stays visible as a failure. A query filter is not evidence that a company
   operates in that city or industry.
4. **People are not guessed.** Do not invent people, job titles, emails, or phone
   numbers. Predicted email addresses are not verified contacts and are never
   exported or contacted.
5. **The human owns the decision.** The system proposes and explains; a named
   reviewer approves or rejects. A score, search rank, or model confidence cannot
   replace evidence or the approved ICP.
6. **Spend is bounded before use.** Every paid source has an owner-approved
   per-run and monthly cap. Stop before the cap; report the shortfall. Do not
   silently switch to another paid provider.
7. **CRM writes are reversible and attributable.** Upserts are idempotent,
   tenant-scoped, and recorded with a run ID and source bundle. Initial results
   enter a review queue, not an outbound campaign.

## 3. What “real-time” means for this pilot

Search APIs do not provide a complete live feed of every new business event. The
system can react quickly to events it is permitted to observe, then verify them;
it cannot promise that the public web has exposed every new lead immediately.

Use these separate clocks:

| Clock | Starts | Ends | Draft pilot target |
|---|---|---|---|
| Trigger handling | Approved feed/event is received | Research job is queued | p95 under 2 minutes |
| First research packet | Job is queued | Evidence-backed company packet reaches review | p95 under 60 minutes |
| Human review | Packet reaches review | Reviewer decision is recorded | Owner sets during pilot |
| Source freshness | Source says the event/value was observed | Current time | Show source date; never replace it with fetch time |

The first two numbers are proposed targets, not measured service guarantees.
Measure them on the current deployment before promising them to sales. If no
approved webhook or event feed exists, run an incremental batch on an owner-set
schedule. Start with hourly polling during the approved operating window; use a
15-minute interval only for an explicitly selected high-priority campaign with a
matching spend cap. These intervals are pilot defaults to confirm, not facts
about current provider behavior.

## 4. Owner inputs required before live scaling

The owner supplies and versions:

- **Offer truth:** exact products, real capabilities, supported industries,
  delivery regions, exclusions, proof/case studies that may be used in a pitch.
- **Target policy:** company types, geographies, size bands, decision-maker roles,
  acceptable company-level contact routes, and disqualifiers.
- **Suppression data:** existing customers, active opportunities, competitors,
  do-not-contact/do-not-enrich records, and the effective date of each list.
- **Source permission:** which public sites, licensed datasets, and provider
  accounts may be used and for which fields.
- **Spend authority:** monthly ceiling, per-run ceiling, allowed provider order,
  and whether contact enrichment is enabled. No amount is assumed here because
  the available account plans and remaining credits have not been verified.
- **Speed and review:** operating hours/time zone, required review window, and
  whether hourly or 15-minute polling is approved.
- **Data lifecycle:** retention period, deletion owner, export rules, and the
  fields that may leave the CRM.

Until these inputs exist, the corresponding rule remains `UNKNOWN` and automatic
acceptance stays off. Existing suppression data must not be described as a
complete customer or competitor list unless the owner confirms its coverage.

## 5. Data acquisition contract

### 5.1 Source order

Use the least expensive permitted source that can answer the current question:

1. **Owner-provided and internal data:** approved CRM records, prior reviewed
   leads, customer lists, and user-supplied company lists. Deduplicate before
   external lookup.
2. **Company-owned public sources:** official company site, product/service
   pages, locations, newsroom, leadership/team pages, and contact pages. Keep the
   exact page and relevant excerpt. Search for buyer companies and product-related
   operating needs, not job openings or candidates.
3. **One approved web-search provider:** use Serper or Tavily only when the
   official source or internal record does not answer the question. A first-pass
   run uses one provider; a second provider is a bounded fallback for a specific
   evidence gap, not a silent retry loop.
4. **Contact enrichment:** only after the company passes the company-fit review
   gate. Use Apollo or Hunter only for an owner-approved person/role question.
   ZeroBounce may report mailbox deliverability; it does not prove identity,
   employment, role, or permission to contact.
5. **Human review:** resolve conflicting or missing high-impact facts manually
   using permitted sources. Record the reviewer and decision.

Provider outage, rate limit, authentication failure, empty result, and exhausted
budget remain distinct statuses. They must not become an empty success or an
invented result. Search and extraction code is in
[`apps/agent/sources/layer_e_search.py`](../../apps/agent/sources/layer_e_search.py).

### 5.2 Minimum record shape

Each company research pack sent to the CRM contains:

| Field | Required rule |
|---|---|
| `org_id`, `run_id`, `icp_id`, `icp_version` | Required for tenant isolation and reproducible decisions |
| Company display name and canonical domain | Store the observed form and source; dedupe on normalized domain when available |
| Product/operational fit | Claim-level evidence; do not infer fit from search terms alone |
| Location and industry | Keep only when supported by a source; distinguish headquarters, branch, and served market |
| Signal and signal date | Include the source's date; if absent, mark date unknown |
| Person, role, and contact route | Optional; each field needs its own evidence and freshness check |
| Decision and reasons | `PASS`, `FAIL`, or `UNKNOWN` per rule; show why the record needs review or was rejected |
| Source bundle | URL, source class, excerpt/response path, basis, observed date, fetched date, and source status |
| Cost and timing | Provider calls/credits used, queue time, completion time, and any shortfall |
| Review state | `NEEDS_REVIEW`, `APPROVED`, `REJECTED`, or `STALE`; reviewer and timestamp when human-reviewed |

The current claim foundation defines field-specific freshness windows and
provenance checks in [`apps/agent/tools/claims.py`](../../apps/agent/tools/claims.py).
Keep those checks authoritative; this document does not change code behavior.

## 6. Research and CRM workflow

1. **Create a versioned campaign brief.** Record the approved product, ICP,
   location/role targets, lists, source permissions, polling interval, and spend
   caps. Do not start a paid run if any required cap is missing.
2. **Form queries from the brief.** Preserve the query, search location, source,
   and reason for the query. Build queries around buyer-company types, the
   owner's product and relevant operating needs, and target geography. Do not
   create job-search, job-board, or candidate-search queries. Vary query families
   so a small budget does not get consumed by only the first location or phrase.
   Treat all returned items as candidates, not facts.
3. **Deduplicate before enriching.** Match within the tenant on normalized
   domain, then use a cautious name/location match for records with no domain.
   Potential matches go to review; do not merge uncertain companies.
4. **Verify the company.** Confirm the company exists and is a potential buyer
   for a specific owner-approved InfoTech product. Reject providers, directories,
   articles, job boards, job posts, and irrelevant companies even when their
   keywords match.
5. **Check exclusions and freshness.** Compare against the owner-versioned
   customer, competitor, open-deal, and suppression lists. If a required list is
   absent or stale, mark the exclusion check incomplete and do not auto-accept.
6. **Research a decision-maker only when useful.** Search for a current role
   after company fit is supported. Keep a company contact route if no person is
   confirmed. Do not spend person-level credits on every search result.
7. **Draft a source-backed pitch.** Use only supported company facts and approved
   offer claims. Attach the references used. If evidence is too thin, return a
   visible “pitch not generated / more evidence needed” state.
8. **Upsert to the existing CRM.** Use an idempotency key based on tenant,
   canonical company identity, and campaign. Store the evidence pack and review
   state; do not create duplicate records on retries.
9. **Human reviews and labels.** The reviewer records correct/incorrect,
   relevant/irrelevant, stale/conflicting, and the reason. Corrections feed the
   next offline evaluation set; they do not silently rewrite old evidence.
10. **Report the run honestly.** Show candidates found, supported companies,
    accepted/rejected/unknown counts, provider statuses, spend, latency, and
    shortfalls. A provider failure remains visible.

The current service stack already separates agent work from the API and CRM UI;
keep CRM writes behind the existing API boundary rather than adding a second
write path. The current agent entry point is
[`apps/agent/main.py`](../../apps/agent/main.py), and the API bootstrap is
[`apps/api/src/main.ts`](../../apps/api/src/main.ts).

## 7. Cost and capacity controls

### Draft pilot defaults

- Reuse the current custom CRM, database, caches, and installed provider
  integrations. No new CRM subscription, vendor, framework, or dependency is
  part of this draft.
- Search one provider first. Use a second provider only for a named unresolved
  evidence gap and only when the run budget permits it.
- Do not call Apollo/Hunter/ZeroBounce for every candidate. Run person-level
  enrichment only after a company passes the company-fit gate and a reviewer or
  approved rule requests a person.
- Reserve provider budget before a request. Count retries, fallback providers,
  and failed billed requests. Stop when the remaining account balance or cap is
  unknown.
- Cache responses only where provider terms permit it; retain provenance and
  expiry. Never use a simulated provider hit as production evidence or a billable
  result.
- Make the batch size and query cap configurable per campaign. The owner sets
  actual numeric caps after checking current entitlements and rates.

There is not yet a defensible “cost per accepted lead” number. Establish it from
the pilot using actual provider bills/credits divided by human-approved leads;
report cost per reviewed pack as well. Do not optimize only for raw lead count.

## 8. Acceptance, service levels, and scale gates

Report these measures for each campaign:

- **Supported-company precision:** correct owner-ICP companies among reviewed
  accepted companies. Measure against a held-out, human-labelled sample.
- **Relevant yield:** supported target companies per search request and per
  provider credit.
- **Contact correctness:** current person/role matches among reviewed contacts;
  report separately from company precision.
- **Evidence coverage:** percentage of material claims with usable source,
  excerpt/response path, basis, and date.
- **Freshness:** percentage of accepted claims inside their field freshness
  window; stale values require re-verification or downgrade.
- **Cost:** actual credits/currency per reviewed pack and per approved company.
- **Speed:** p50/p95 from trigger to first packet and from packet to human review.
- **Reliability:** duplicate rate, provider status counts, failed/partial runs,
  and jobs delayed or dropped.

Pilot exit rules:

1. No accepted company has an unsupported material fact; no unknown rule is
   silently treated as passed.
2. Every accepted company has a review decision and source bundle; contact data
   has separate person-level evidence.
3. Spend stays within the owner's approved caps, and costs can be reconciled to
   provider usage.
4. Latency and quality are measured on actual runs; no real-time or accuracy
   guarantee is made before evidence supports it.
5. A small 50-company pilot may compare workflow and provider economics; it does
   not prove 99% precision. The existing upgrade plan treats 99% as a proposed
   target, not a result.
6. Only after the owner accepts the pilot report may batch size or polling
   frequency increase. Automatic outreach and automatic acceptance require a
   separate, explicit approval.

## 9. Responsibilities

| Owner | Agent/system | Human reviewer |
|---|---|---|
| Supply accurate offer/ICP and versioned exclusion lists | Keep source facts, unknowns, errors, spend, and timestamps visible | Accept, reject, or request more evidence; give a reason |
| Approve provider rights, budgets, schedule, and retention | Search only within configured source and cost caps | Correct company/person matches without inventing missing facts |
| Decide campaign priority and CRM fields | Keep tenant isolation, dedupe, and audit trail | Review pitch truth and usefulness before sales use |
| Set release gates and approve scale | Pause on cap, auth, policy, or persistent provider failure | Mark stale/conflicting evidence for recheck |

## 10. Decisions still needed

Fill these before enabling the first live campaign:

| Decision | Owner answer |
|---|---|
| Product(s) and capability claims allowed in pitches | Pending |
| ICP, territories, company sizes, buyer roles | Pending |
| Current customers, open deals, competitors, suppression lists | Pending |
| Permitted source/provider order | Pending |
| Per-run and monthly spend caps | Pending |
| Pilot operating hours and hourly vs 15-minute mode | Pending |
| Pilot sample size and reviewer | Pending |
| Retention, export, and outbound rules | Pending |

Until these are filled, this remains an operating draft and no live lead campaign
is authorized by this document.

## 11. Current evidence and references

- Repository architecture and prior proposed discovery workflow:
  [`SALES_DISCOVERY_V2_APPROVAL_PLAN_2026-12-08.md`](SALES_DISCOVERY_V2_APPROVAL_PLAN_2026-12-08.md).
- Search provider adapters:
  [`layer_e_search.py`](../../apps/agent/sources/layer_e_search.py).
- Provenance and freshness checks:
  [`claims.py`](../../apps/agent/tools/claims.py).
- **Job-signal implementation note:** the current agent contains an optional job
  posting signal path in [`a1_discovery.py`](../../apps/agent/agents/a1_discovery.py),
  [`lead_quality.py`](../../apps/agent/tools/lead_quality.py), and
  [`layer_h_jobs.py`](../../apps/agent/sources/layer_h_jobs.py). Sales-only mode
  disables it by default, but this contract forbids enabling it for InfoTech
  buyer-discovery campaigns.

This document is a draft contract for workflow alignment. It does not prove
provider coverage, live latency, delivered accuracy, or actual operating cost.
