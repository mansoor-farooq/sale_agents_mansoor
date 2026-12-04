# Competitive Benchmark Plan

## Objective

Measure whether Sales Agent Team produces more relevant, verified, and actionable leads for a defined company than comparable tools. Report evidence and percentage points, not marketing guesses.

## Comparison set

1. Apollo — prospecting database, enrichment, intent, scoring, sequences, and API.
2. Clay — multi-provider enrichment waterfalls and AI research workflows.
3. HubSpot Sales Hub — outreach, sequences, pipeline, automation, meetings, and forecasting.
4. Salesforce Sales Cloud — account/contact/lead/opportunity management and enterprise forecasting.

## Standard test pack

- 100 target companies in Pakistan: Karachi, Lahore, Islamabad, and one additional city.
- Three company-defined services and three industries.
- One identical ICP, location scope, company-size range, and buying-signal set.
- The same time window, sample limit, and provider-credit ceiling for every product.
- A manually reviewed truth set marking relevant company, relevant service need, valid contact, and qualified lead.

## Metrics

| Metric | Definition |
|---|---|
| Discovery precision | Relevant discovered companies / all discovered companies |
| Service-need precision | Companies with verified need for the selected service / discovered companies |
| Contact coverage | Companies with at least one usable decision-maker contact |
| Verified contact rate | Contacts passing email/phone verification |
| Qualified lead rate | Leads meeting the truth-set qualification rules |
| Time to first qualified lead | Minutes from run start to first accepted lead |
| Cost per qualified lead | Provider/API cost divided by qualified leads |
| Governance score | Tenant isolation, role controls, audit evidence, and export controls |

## Scoring

Use a 0–5 score per category and normalize to 100:

| Category | Weight |
|---|---:|
| Discovery coverage | 20 |
| Service-intent and location precision | 15 |
| Enrichment and verification | 15 |
| Workflow and outreach automation | 15 |
| Pipeline and forecasting | 10 |
| Tenant security and auditability | 10 |
| Integrations and API | 5 |
| Usability | 5 |
| Cost per qualified lead | 5 |

`Total score = sum(category score / 5 × category weight)`

Report both percentage-point difference and relative difference:

`percentage points = Sales Agent Team score - competitor score`

`relative advantage = (Sales Agent Team score - competitor score) / competitor score × 100`

## Decision rule

Do not call the product “better” until the same result is reproduced in at least three runs. Publish the sample size, provider spend, failed records, and manual-review agreement next to every score.

## Product hypothesis

Sales Agent Team should compete on company-defined service intent, Pakistan-focused geography, evidence-backed signals, tenant governance, and provider-neutral routing. It should not initially compete on global contact-database size, dialer depth, or a mature outbound email ecosystem.
