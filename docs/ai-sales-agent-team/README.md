# Sales Agent Team

This folder is the product-planning workspace for the private Sales Agent Team product. It keeps competitive research, cost controls, and the staged roadmap separate from the running application code.

For the implementation map, read the [Organization & Architecture guide](./ORGANIZATION_AND_ARCHITECTURE.md). It is the companion README for tenant structure, runtime services, role ownership, data flow, audit visibility, local startup, and verification.

## Product position

Build a private, company-specific sales intelligence system that finds and qualifies prospects from each company's own services, geography, and buying signals. The product should feel like a private sales application to customers; tenant architecture, provider routing, and governance remain internal implementation details.

## Documents

- [Organization & architecture](./ORGANIZATION_AND_ARCHITECTURE.md) — the operational map for the running product and its tenant boundaries.
- [Competitive benchmark plan](./COMPETITIVE_BENCHMARK_PLAN.md) — a fair test against Apollo, Clay, HubSpot, and Salesforce.
- [Free-tier cost-control plan](./FREE_TIER_COST_CONTROL_PLAN.md) — how to validate value without uncontrolled API spend.
- [Implementation roadmap](./IMPLEMENTATION_ROADMAP.md) — staged delivery from private pilot to paid scale.
- [Secure Company Workspace Plan](./SECURE_COMPANY_WORKSPACE_PLAN.md) — role, route, API, 404, and fail-closed hardening before the next security release.
- [Sales-only lead flow](./SALES_ONLY_LEAD_FLOW.md) — sales-focused discovery, quality gates, speed controls, progress semantics, and verification.

## Guardrails

- Do not claim a competitor percentage advantage without a repeatable benchmark run.
- Do not enable expensive enrichment automatically for every discovered company.
- Keep source evidence, provider usage, and cost visible to internal administrators.
- Keep customer-facing branding private and avoid exposing tenant/platform terminology.
