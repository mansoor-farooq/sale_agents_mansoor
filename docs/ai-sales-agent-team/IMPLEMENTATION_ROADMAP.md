# Implementation Roadmap

## Phase 0 — private pilot

- Keep customer-facing branding as Sales Agent Team.
- Use company-defined services, locations, industries, and buying signals.
- Run small, manually reviewed campaigns.
- Capture provider usage, source evidence, and cost per qualified lead.

## Phase 1 — reliable qualification

- Add a benchmark run record and immutable metric snapshot.
- Add per-company daily/monthly budget controls.
- Add cache-hit and provider-cost reporting for internal administrators.
- Make source evidence mandatory for accepted leads.

## Phase 2 — sales execution

- Add controlled follow-up templates and approval before sending.
- Add calendar/meeting handoff and basic email sequence support.
- Add CRM export/sync only after lead quality is proven.

## Phase 3 — paid scale

- Add provider routing policies per company and per service.
- Add plan limits, usage alerts, and overage blocking.
- Add repeatable competitor benchmark reports.
- Expand integrations only where measured conversion justifies the cost.

## Release checks

- Tenant boundary tests pass.
- Role and audit tests pass.
- Free-tier budget cannot be bypassed by changing UI values.
- Every accepted lead has evidence.
- Cost and quality metrics are reproducible from stored run data.
