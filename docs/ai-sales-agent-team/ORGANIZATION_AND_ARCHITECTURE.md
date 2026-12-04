# Organization & Architecture

This document is the short operational map for Sales Agent Team. It explains how the product is organized at runtime and where tenant, role, module, agent, data, and audit boundaries are enforced.

## 1. Product organization

Sales Agent Team is one private sales application with isolated company workspaces. Customers should experience a private workspace; the multi-company implementation stays behind the API and authorization boundary.

```mermaid
flowchart TB
    PLATFORM[Platform Super Admin]
    PLATFORM --> TENANTS[Organizations / tenants]
    TENANTS --> COMPANY[Company workspace]
    COMPANY --> USERS[Company Admin, Sales Manager, Sales Rep, Researcher, Read-only]
    COMPANY --> CATALOG[Services, sources, scoring, modules]
    COMPANY --> ICP[ICP and campaign inputs]
    ICP --> CAMPAIGN[Campaign run]
    CAMPAIGN --> LEADS[Companies, contacts, leads, pipeline]
```

### Organization rules

- An `Organization` is the tenant boundary. Users, services, sources, ICPs, campaigns, companies, leads, tasks, deals, and reports belong to an organization.
- `PLATFORM_ADMIN` is global and can provision, activate, deactivate, and configure organizations.
- `SUPER_ADMIN` is the company-level **Company Admin** role. It can manage only its own workspace and cannot grant `PLATFORM_ADMIN`.
- A tenant is selected from verified session membership; the client cannot switch a user into another organization by changing a URL, ID, or form field.
- Deactivated organizations cannot sign in or use tenant APIs. Duplicate organization provisioning must be idempotent.

## 2. Runtime architecture

```mermaid
flowchart LR
    B[Browser]
    W[Next.js web :3000]
    A[NestJS API :3001/api]
    G[FastAPI + LangGraph agent :8001]
    P[(PostgreSQL)]
    R[(Redis / queue)]
    S[Registries, search, websites, optional providers]
    B --> W
    W -->|httpOnly session| A
    A --> P
    A -->|campaignId + orgId + config| G
    G --> S
    G -->|progress / results| A
    G -. optional queue .-> R
    A --> R
```

| Boundary | Owns | Must not do |
| --- | --- | --- |
| `apps/web` | Navigation, forms, dashboards, loading/error/empty states, role/module-aware presentation | Treat hidden UI as authorization or invent tenant IDs |
| `apps/api` | Authentication, session membership, RBAC, module gates, tenant scoping, business writes, audit writes | Trust an organization ID supplied by the browser without membership validation |
| `apps/agent` | Discovery, enrichment, evidence, scoring and progress for an API-dispatched run | Become an independent authorization layer or choose a different tenant |
| PostgreSQL | Durable tenant data, source evidence, job state, audit records | Be accessed directly by the browser |
| Redis | Cache, progress, rate limits, optional queue transport | Be treated as the source of truth for ownership |

## 3. Role and module ownership

| Role | Workspace scope | Main capabilities | Restricted capabilities |
| --- | --- | --- | --- |
| `PLATFORM_ADMIN` | All organizations | Organization lifecycle, module assignment, global settings, audit review/export | No tenant boundary bypass is allowed for ordinary user actions |
| `SUPER_ADMIN` / Company Admin | Own organization | Users/teams, services, sources, scoring, company configuration, all enabled sales modules | Other organizations, platform role assignment, audit center |
| `SALES_MANAGER` | Own organization/team | Campaign workflow, lead assignment, follow-ups, team pipeline and reports | User administration, modules, global settings, audit center |
| `SALES_REP` | Own organization/assigned work | Assigned leads, statuses, notes, follow-ups and deals | Users, company settings, modules, audit center |
| `RESEARCHER` | Own organization | ICP/research and review capabilities explicitly granted by API | Admin and audit operations |
| `READ_ONLY` | Own organization | Permitted read-only dashboard and analytics views | Mutations, administration, audit center |

Enabled modules are a capability filter, not a security boundary. Every API handler still checks the authenticated role, organization membership, module, and record ownership.

## 4. Request and data flow

1. The user signs in through `/api/auth/login`; the server reloads the user and organization membership from the database.
2. Guards establish the verified actor, role, active organization, and session revocation state.
3. A Company Admin defines services, source settings, scoring, locations, and ICP inputs for the current organization.
4. A campaign request is validated against the same organization. The API creates a `PENDING` run and dispatches `campaignId`, `orgId`, and sanitized configuration to the agent.
   Customer campaigns are normalized to the sales-only contract server-side; the browser cannot re-enable job-board signals by changing the payload.
5. The agent executes discovery, identity resolution, company research, opportunity matching, contact enrichment, verification, and scoring through configured sources.
6. Results and evidence return through the API and are persisted with the same organization scope. The agent cannot assign a different tenant.
7. The web app reads tenant-scoped companies, leads, review items, pipeline, tasks, and analytics. Sales staff act only within their allowed role scope.

### Sales-only campaign path

Campaigns are configured for selling the company’s selected services. The default path sets `salesOnly: true`, keeps hiring/job signals disabled, runs bounded parallel discovery, rejects listicle/directory/PDF search pages, and then performs bounded enrichment before scoring. See the [Sales-only lead flow](./SALES_ONLY_LEAD_FLOW.md) for the quality contract and verification checklist.

## 5. Audit and security flow

- Server-side audit events are append-only and redact passwords, tokens, API keys, MFA secrets, and other sensitive fields.
- Only `PLATFORM_ADMIN` can call `/api/audit/*` and view the Audit Center.
- Platform Admin actions continue to be recorded for security and retention, but the operator-facing Audit Center intentionally excludes Platform Admin activity from its visible lists, timelines, overview counts, and exports. Company-level `SUPER_ADMIN` activity remains visible.
- UI route hiding is only a usability feature. API guards/services are the enforcement point for tenant isolation and role permissions.
- Direct URL, ID, query, websocket, and agent-callback changes must not cross organization boundaries.

## 6. Local runbook

From the repository root:

```powershell
pnpm install
docker compose up -d postgres redis
pnpm --filter @infa/shared-types build
pnpm --filter @infa/api db:generate
pnpm --filter @infa/api db:migrate
```

Run the three services in separate terminals:

```powershell
pnpm --filter @infa/api dev
pnpm --filter @infa/web dev
Set-Location apps/agent
python -m uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

Expected local endpoints:

- Web: `http://localhost:3000`
- API health: `http://localhost:3001/api/health`
- Agent health: `http://localhost:8001/health`

During a campaign, the UI should show the current agent stage and separate discovered, researched, qualified, and failed counters. A low percentage is no longer inferred from qualified leads alone.

Use `.env.example` as the configuration contract. Keep `.env`, provider keys, bootstrap passwords, database dumps, and generated build output out of Git.

## 7. Verification checklist

```powershell
pnpm --filter @infa/web lint
pnpm --filter @infa/web typecheck
pnpm --filter @infa/api lint
pnpm --filter @infa/api typecheck
pnpm --filter @infa/api test
```

For a live smoke test, verify web/API/agent health, sign in as Platform Super Admin, open or provision a tenant, enable only its intended modules, sign in as Company Admin, create a permitted team role, run a small campaign, and confirm that the resulting records and API calls remain inside the selected organization.

## Related documents

- [Product planning README](./README.md)
- [Secure Company Workspace Plan](./SECURE_COMPANY_WORKSPACE_PLAN.md)
- [Audit and security](../AUDIT_AND_SECURITY.md)
- [Database backup and restore](./DATABASE_BACKUP_AND_RESTORE_PLAN.md)
- [Implementation roadmap](./IMPLEMENTATION_ROADMAP.md)
