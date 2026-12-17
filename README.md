# INFA Sales Agent

**Find the right companies. Verify the right people. Give each sales team a clear next step.**

INFA is a multi-tenant B2B prospecting and sales-workflow platform. A platform operator provisions companies; each company configures its own services, data sources, users, and campaigns; the research agent discovers and enriches prospects; the sales team reviews leads and moves qualified opportunities through its pipeline.

> **Data honesty:** results depend on tenant configuration, provider credentials, source availability, and verification strength. A successful API response or saved campaign does not by itself prove that external providers returned live data. The source and verification evidence attached to each result should be inspected.

## At a glance

```mermaid
flowchart LR
    PA[Platform Super Admin] -->|creates tenant and enables modules| O[Organization / Tenant]
    CA[Company Admin] -->|configures services, sources, users| O
    O --> ICP[ICP + campaign settings]
    ICP --> API[NestJS API]
    API -->|dispatch with orgId| AG[FastAPI + LangGraph agent]
    AG --> SRC[Internal records + registries + web + optional providers]
    SRC --> AG
    AG -->|evidence, company, contacts, score| DB[(PostgreSQL)]
    DB --> UI[Web app: review, leads, pipeline, analytics]
    UI --> REP[Sales Manager / Sales Rep]
    API --> AUD[(Audit events)]
    PA -->|only role that can view| AUD
```

## Documentation map

Start with the [Organization & Architecture guide](docs/ai-sales-agent-team/ORGANIZATION_AND_ARCHITECTURE.md) for the runtime topology, tenant boundaries, role ownership, data flow, audit behavior, and local verification checklist.

The [product-planning README](docs/ai-sales-agent-team/README.md) links the roadmap, cost controls, benchmark plan, and secure workspace plan. Operational references are also available for [audit and security](docs/AUDIT_AND_SECURITY.md) and [database backup/restore](docs/ai-sales-agent-team/DATABASE_BACKUP_AND_RESTORE_PLAN.md).

## Product architecture

| Component | Responsibility | Local address |
| --- | --- | --- |
| `apps/web` | Next.js 14 console, navigation, forms, dashboards, and tenant-aware screens | `http://localhost:3000` |
| `apps/api` | NestJS REST/WebSocket API, authentication, authorization, tenant scoping, business logic | `http://localhost:3001/api` |
| `apps/agent` | FastAPI + LangGraph prospect research and enrichment service | `http://localhost:8001` |
| `packages/shared-types` | Shared TypeScript types, enums, and tenant-module definitions | Workspace package |
| PostgreSQL | Tenants, users, campaigns, companies, leads, evidence, tasks, deals, and audit events | `localhost:5432` |
| Redis | Cache, progress/events, rate limits, and optional Celery queue | `localhost:6379` |

The API is the control plane: it authenticates users, derives their tenant from the verified session, checks role and enabled modules, and scopes reads/writes. The agent receives a campaign and its organization scope from the API; it is not a substitute for API authorization.

## Tenant, roles, and access

Each `Organization` is a tenant. Company, lead, campaign, pipeline, and configuration queries are scoped to the authenticated `orgId`. The frontend hides routes and controls the user cannot use, while API guards and services enforce access independently.

| Database role | UI name | Scope and intended access |
| --- | --- | --- |
| `PLATFORM_ADMIN` | **Platform Super Admin** | Global platform operations: create/update/deactivate organizations, assign company admins, enable tenant modules, global settings, and all audit logs. Only this role can read audit APIs. |
| `SUPER_ADMIN` | **Company Admin** | Own tenant only: manage company users and roles, company settings, enabled modules, services, sources, and scoring configuration. Cannot grant `PLATFORM_ADMIN`, manage another tenant, or view audit logs. |
| `SALES_MANAGER` | **Sales Manager** | Own tenant: manage campaign workflow, assign leads/follow-ups, and view team pipeline and analytics. Cannot create or administer company accounts. |
| `SALES_REP` | **Sales Rep** | Own tenant and assigned work: update permitted lead statuses, add notes, and manage follow-ups/deals. No user, tenant, or module administration. |
| `RESEARCHER` | **Researcher** | Own tenant: work with ICPs, discovery/research, company records, evidence, and review workflows allowed by the API. No company-user administration or audit access. |
| `READ_ONLY` | **Read-only** | Read-only dashboard/analytics and permitted own security views; no mutations or audit access. |

`SUPER_ADMIN` is the existing company-level role name in the database and API; the UI calls it **Company Admin**. It is not the global platform role. A login can include an organization slug when the same email belongs to multiple organizations. The auth strategy reloads the user and active organization from the database and rejects a token whose organization does not match that membership. A deactivated organization cannot be used to sign in or access tenant APIs.

### Core access boundaries

- Organization administration and the global audit APIs are guarded for `PLATFORM_ADMIN`.
- Company-user mutations are guarded for `SUPER_ADMIN`; company admins cannot assign the platform role.
- Campaign endpoints require the `campaigns` module and an allowed tenant role.
- Lead endpoints require `leads`; review-queue operations also require `review-queue`.
- Company research pages require `companies`; workbench and deals require `workbench` and, for deals, `pipeline`.
- Analytics requires the tenant's `analytics` module.
- Module visibility in the web console is not the security boundary: the API also checks role, module, and tenant scope.

## The end-to-end workflow

### 1. Provision the company

1. A Platform Super Admin signs in to the platform console.
2. They create or open an organization, set its active state, enable the modules it purchased/needs, and provision a Company Admin.
3. Provisioning is idempotent for the InfoTech seed organization: it should reuse the existing organization instead of creating a duplicate.
4. The Company Admin signs in under that organization's tenant context. Their session does not silently become a platform session or switch organizations.

### 2. Configure tenant-specific sales inputs

The Company Admin manages the company workspace: users/roles, services the company sells, source/provider settings, and scoring configuration. ICPs describe the ideal prospect (industry, location, size/signals, services, and keywords). Campaigns combine an ICP, discovery mode, and run configuration.

These settings are read by organization ID. Two companies can use different service catalogs, source settings, scoring weights, users, and campaigns without sharing tenant records. Provider-backed sources only run when configured and available.

### 3. Create and dispatch a campaign

The web app calls the API under the signed-in session. The API derives `orgId` from the authenticated user, checks that the ICP belongs to the same tenant, creates the campaign/job batch as `PENDING`, and dispatches to `AGENT_SERVICE_URL` (`http://localhost:8001` by default) with campaign ID, organization ID, discovery mode, and configuration.

When the agent accepts the dispatch, the API marks the campaign `RUNNING` and records administrative activity/progress. If the agent cannot be reached, the campaign can remain `PENDING` with a dispatch warning. Check campaign status and agent health; do not interpret the campaign record alone as evidence that discovery ran.

### 4. Agent research stages

The LangGraph workflow runs the following ordered stages. A node failure routes through failure handling instead of pretending the run completed:

| Stage | What it does |
| --- | --- |
| **A1 — Discovery** | Builds searches from the ICP and selected discovery mode; queries enabled source layers for candidate businesses. |
| **A2 — Identity resolution** | Normalizes and deduplicates company identity so multiple source hits can be reconciled. |
| **A3 — Company research** | Collects company facts and source evidence. |
| **A4 — Opportunity matching** | Compares company signals with the tenant's services and looks for a plausible service fit. |
| **A5 — Decision-maker discovery** | Finds relevant people/roles associated with a candidate company. |
| **A6 — Contact enrichment** | Attempts to enrich contact details through configured sources/providers. |
| **A7 — Verification** | Checks contact/email quality using the configured verifier or fallback checks. |
| **A8 — Lead scoring** | Applies the tenant scoring configuration to available fit, intent, and contact evidence. |
| **A9 — Sales intelligence** | Produces context and suggested sales intelligence/next actions for the sales workflow. |
| **Save result** | Persists tenant-scoped company, lead/contact, evidence, and campaign/job progress. |

The agent checks campaign pause/cancel state and reports progress back to the API. When Redis/Celery is configured and reachable with `use_celery` enabled, dispatch can use the queue; otherwise it runs asynchronously in-process. Queue availability changes execution mode, not tenant ownership.

### 5. Review and convert prospects

Research results appear in the tenant's companies/leads and, when applicable, review queue. Authorized staff can inspect evidence, resolve review items, approve qualified leads, assign owners, and add notes. Sales Reps work their assigned records; Managers coordinate team assignments and follow-ups. Deals and tasks in Workbench support ongoing sales activity. Analytics summarizes only the current tenant's data.

Typical campaign states are `PENDING`, `RUNNING`, `PAUSED`, `COMPLETED`, `FAILED`, and `CANCELLED`. Lead statuses include discovery/research/review states followed by sales stages such as `ASSIGNED`, `CONTACTED`, `REPLIED`, `INTERESTED`, `MEETING_SCHEDULED`, `PROPOSAL_SENT`, `NEGOTIATION`, `WON`, `LOST`, and `FOLLOW_UP`.

## Where prospect data comes from

The waterfall in `apps/agent/sources/waterfall.py` can use the following source families, subject to the selected mode, organization source configuration, credentials, geographic applicability, rate limits, and provider availability:

| Layer | Source family | What to expect |
| --- | --- | --- |
| A | INFA internal database | Existing tenant-scoped records and deduplication candidates. |
| B | FBR | Pakistan tax/business registry signals where applicable. |
| C | Chambers | Chamber/member directories where available. |
| D | SECP | Pakistan company registry information where applicable. |
| E | Web search | Configured Serper, Tavily, or Brave search results. |
| F | Public business/social pages | Publicly accessible business identity and profile signals. |
| G | Company websites | Company pages and other public site content. |
| H | Job signals | Hiring/career signals that may indicate activity or need. |
| I | Optional B2B providers | Apollo, Prospeo, CUFinder, Hunter, and Datagama when configured. |

The query builder derives search terms from the ICP's industry, city/area, services, and keywords; built-in Pakistan industrial locations can contribute to searches. Discovery modes choose different source paths (for example industry, service, geographic, import, cross-sell, or similar-company workflows). Pakistan registries are skipped when the target geography is outside Pakistan. Source configurations, kill switches, provider budgets, rate limits, and source incidents can change which layers actually run.

### Evidence and verification

- Company and contact records can retain source URLs/evidence and source-quality metadata; use these to verify where a claim came from.
- Optional enrichment providers require their own valid API credentials and available quota. An empty result can mean no match, a disabled source, a provider limit, or a provider/network failure.
- ZeroBounce is used when configured. Otherwise email checks can fall back to DNS/MX checks.
- Email results may include `VERIFIED`, `LIKELY_VALID`, `CATCH_ALL`, `UNVERIFIED`, or `INVALID`. A DNS/MX or `LIKELY_VALID` result is not the same as a provider-confirmed `VERIFIED` result.
- Lead scores are generated from the tenant's scoring configuration and the evidence available. A high score is a prioritization signal, not a guarantee of fit or successful contact.

## Main application areas and API map

All API routes use the global `/api` prefix. The API controllers are the final permission boundary.

| Area | API route family | Purpose |
| --- | --- | --- |
| Authentication | `/api/auth/*` | Login, refresh/logout, current user, password change, MFA/recovery flows. |
| Organizations | `/api/organizations/*` | Platform-level tenant listing, creation/update, and company-admin provisioning. |
| Users | `/api/users/*` | Tenant user listing, creation, role assignment, activation, and recovery. |
| Tenant settings | `/api/settings/*` | Services, source configs/incidents, scoring, and cache controls. |
| ICPs | `/api/icps/*` | Ideal customer profiles and match preview. |
| Campaigns | `/api/campaigns/*` | Create/list/read, progress, pause/resume/cancel, and removal. |
| Companies | `/api/companies/*` | Tenant company records, import, leads/evidence/signals, merge, and refresh. |
| Leads | `/api/leads/*` | Lead search/detail, review, approval, assignment, status, notes, export. |
| Workbench | `/api/workbench/*` | Sales tasks, deals, and suppressions. |
| Analytics | `/api/analytics/*` | Tenant dashboards, pipeline, trends, scores, and coverage. |
| Audit | `/api/audit/*` | Global audit review, export, and retention; Platform Super Admin only. |
| Agent callbacks | `/api/agents/internal/*` | Agent progress/source events back to API. |
| Health | `/api/health` and agent `/health` | Service liveness checks. |

The frontend navigation is also filtered by role and enabled modules. For a route or action that appears missing, check both the user's role and the organization's module configuration, then inspect the API response rather than assuming the record does not exist.

## Data lifecycle and status troubleshooting

```mermaid
sequenceDiagram
    actor User
    participant Web
    participant API
    participant Agent
    participant Sources
    participant DB as PostgreSQL
    User->>Web: Sign in with email + organization context
    Web->>API: Authenticated request
    API->>API: Verify user, role, module, active orgId
    User->>Web: Create campaign from tenant ICP
    Web->>API: POST campaign
    API->>DB: Save PENDING campaign/job batch
    API->>Agent: Dispatch campaignId + orgId + config
    Agent->>Sources: Run enabled waterfall providers
    Sources-->>Agent: Candidate facts + source evidence
    Agent->>DB: Persist org-scoped results and progress
    Agent-->>API: Progress/completion events
    Web->>API: Refresh campaign, leads, review queue
    API-->>Web: Tenant-scoped results and statuses
```

If a campaign produces no leads, inspect the path in this order:

1. **Tenant/session:** correct organization slug, active organization, and user role.
2. **Module access:** tenant has `campaigns`, `companies`, and `leads` enabled for the pages/actions being used.
3. **Campaign inputs:** ICP exists in the same tenant and has meaningful industry/location/services/keywords; selected mode is appropriate.
4. **Dispatch:** campaign status, API logs, `AGENT_SERVICE_URL`, and agent `/health`.
5. **Source readiness:** active source configs, credentials, provider quota, geography, kill switch/incidents, and network access.
6. **Run progress:** agent callback/Redis progress, job counts, and whether a node failed or campaign was paused/cancelled.
7. **Result quality:** persisted evidence and verification labels; review queue may hold records that need approval before sales use.

## Quick install (humans and AI agents)

Prerequisites: Node.js >= 20, pnpm 10 (`corepack enable`), Python >= 3.11, and either Docker Desktop or your own PostgreSQL (pgvector) + Redis on the default ports.

```bash
git clone <this-repo-url> sale_agents && cd sale_agents
pnpm setup:local          # add `-- --no-docker` if you run Postgres+Redis yourself
pnpm verify               # add `-- --smoke` to also boot the API once and probe /api/health
```

What `pnpm setup:local` does, in order (it is safe to re-run and never overwrites an existing `.env`):

1. checks Node, pnpm and Python versions;
2. creates `.env` from `.env.example` with freshly generated `JWT_SECRET`, `JWT_REFRESH_SECRET` and `INTERNAL_AGENT_SECRET` (never printed);
3. starts Postgres and Redis with Docker, or skips this when ports 5432/6379 already answer;
4. `pnpm install --frozen-lockfile`;
5. builds `@infa/shared-types`, then runs `prisma generate` and the non-interactive `prisma migrate deploy` with the root `.env` passed in (Prisma does not read the root `.env` on its own, and `migrate deploy` never resets data);
6. creates `apps/agent/.venv` and installs `apps/agent/requirements.txt` (Playwright browsers only with `-- --with-browsers`);
7. prints the next commands.

It does **not** create accounts or passwords, and needs no provider/LLM API keys. Add keys to `.env` only for integrations you want to use. `pnpm verify` exits non-zero if any check fails, so it is a reliable pass/fail signal for an automated installer.

Common failures: `db:migrate` fails with an authentication error when `DATABASE_URL` in `.env` does not match your Postgres user/password/database (the Docker stack uses the values in `.env.example`); `pip install` fails on Python older than 3.11.

### Observability (API and agent)

- Agent: `GET /metrics` (Prometheus; same internal-caller guard as `/internal/*`) with Celery task duration, retry and failure metrics. Every Celery log line carries `task_id` plus campaign/company/org ids.
- API: `GET /api/metrics` (Prometheus) and structured logs. Set `LOG_FORMAT=json` (default when `NODE_ENV=production`) for one JSON object per line. Each response carries `x-request-id` (reused from the request when it is a safe string), and every log line inside a request includes `requestId`. Query strings are never logged.
- Load baseline: `tools/k6/scripts/` (`api-baseline.js` unauthenticated, `api-auth-baseline.js` read-only authenticated). Download k6 yourself; `k6.exe` and results are git-ignored. Local-only test user: `pnpm --filter @infa/api exec tsx prisma/loadtest-user.ts create <out-file>` (refuses non-local databases; the organization must already exist, e.g. after the admin bootstrap below, and `LOADTEST_ORG_SLUG` selects it).

## Local development

### Requirements

- Node.js 20 or newer and pnpm 10 (`packageManager` is pinned in the root `package.json`).
- Python environment for `apps/agent`.
- Docker Desktop (recommended) or accessible PostgreSQL and Redis instances.
- Provider/LLM API keys only for integrations you want to exercise; no secrets belong in Git.

### Start dependencies and prepare the database

From the repository root in PowerShell:

```powershell
Copy-Item .env.example .env
docker compose up -d postgres redis
pnpm install
pnpm --filter @infa/shared-types build
pnpm --filter @infa/api db:generate
pnpm --filter @infa/api db:migrate
```

Set local secrets and connection strings in `.env` (which is git-ignored). For local platform-account provisioning, set `PLATFORM_BOOTSTRAP_PASSWORD` in the process environment and run:

```powershell
pnpm --filter @infa/api db:bootstrap-admins
```

Bootstrap is designed to preserve existing accounts/passwords and mark newly provisioned accounts for a first-login password change. InfoTech company-admin provisioning uses separate `INFOTECH_ADMIN_NAME`, `INFOTECH_ADMIN_EMAIL`, and `INFOTECH_ADMIN_INITIAL_PASSWORD` variables. Do not put real credentials in this README or commit them.

The Sales Agent Team Admin signs in with `superadmin` (an alias for
`superadmin@salesagentteam.com.pk`). The password is supplied through the local
environment and is never stored in Git. If an existing local bootstrap
password is lost, set `PLATFORM_RESET_PASSWORD` temporarily and run:

```powershell
pnpm --filter @infa/api db:reset-platform-admin
Remove-Item Env:PLATFORM_RESET_PASSWORD
```

The reset marks the account for a password change on first login and records a
sanitized audit event. For a new setup, use `PLATFORM_BOOTSTRAP_PASSWORD` with
`db:bootstrap-admins`; the bootstrap command does not overwrite an existing
account's password.

### Run the services

Use three terminals from the repository root:

```powershell
# Terminal 1 — API
pnpm --filter @infa/api dev
```

```powershell
# Terminal 2 — web app
pnpm --filter @infa/web dev
```

```powershell
# Terminal 3 — agent
Set-Location apps/agent
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

Open `http://localhost:3000`; the API and agent health checks are available at `http://localhost:5001/api/health` (when started with `pnpm dev` or the API default; the Docker stack maps `3001` instead) and `http://localhost:8001/health`. `docker-compose.yml` also describes a full containerized app stack; configure environment values and complete database migrations/bootstrap before expecting a usable tenant login.

### Cache and CSS freshness

- Tenant pages, API responses, and Next static assets send `no-store` cache headers; browser/proxy cache is not a source of truth.
- The web API client and React Query also request fresh data on every navigation/focus.
- `pnpm --filter @infa/web dev` runs a startup guard that quarantines only the generated `.next` directory before rebuilding. It does not touch source code, dependencies, or the database.
- If a previous dev process is still listening on port 3000, stop it before starting another one; otherwise two Next processes can serve different build manifests.

## Configuration reference

Keep `.env`, `.env.local`, and credentials out of commits. Common variables in `.env.example` include:

| Group | Variables (examples) |
| --- | --- |
| Database/cache | `DATABASE_URL`, `REDIS_URL` |
| Auth | `JWT_SECRET`, `JWT_REFRESH_SECRET` |
| Web/API/agent | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `AGENT_SERVICE_URL` |
| LLM | `LLM_PROVIDER`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` |
| Search/email | `SERPER_API_KEY`, `TAVILY_API_KEY`, `ZEROBOUNCE_API_KEY`, `ZEROBOUNCE_API_KEY_FALLBACK` |
| Optional enrichment | `APOLLO_API_KEY`, `APOLLO_API_KEY_FALLBACK`, `PROSPEO_API_KEY`, `CUFINDER_API_KEY`, `HUNTER_API_KEY`, `DATAGAMA_API_KEY` |
| Local bootstrap | `PLATFORM_BOOTSTRAP_PASSWORD`, `INFOTECH_ADMIN_NAME`, `INFOTECH_ADMIN_EMAIL`, `INFOTECH_ADMIN_INITIAL_PASSWORD` |

Exact required values and defaults can change; treat `.env.example` and service configuration as the source of truth.

## Verification commands

```powershell
# API checks
pnpm --filter @infa/api test
pnpm --filter @infa/api build

# Web checks
pnpm --filter @infa/web lint
pnpm --filter @infa/web build

# Agent tests (from apps/agent, with its dependencies installed)
python -m pytest -v
```

For a meaningful live-data check, sign in with a real tenant user, verify the tenant's active modules and source configuration, run a campaign, then inspect campaign progress, returned leads, source evidence, and email verification status. A passing unit/build check does not prove live third-party data retrieval.

## Database backup and recovery

The repository includes a server-side PostgreSQL backup/restore workflow in `tools/database/` and the full operating procedure in `docs/ai-sales-agent-team/DATABASE_BACKUP_AND_RESTORE_PLAN.md`:

```powershell
# Complete custom-format dump plus SHA-256 and pg_restore listing
pnpm db:backup

# Also emit a plain .sql export when an SQL-script import is required
pnpm db:backup -- -IncludePlainSql
```

Backups are full database snapshots (all tenants and application tables), are written to the ignored `backups/database/` directory, and must be scheduled by the deployment host (daily by default, or every two days/weekly as required). Never commit a dump or expose it through the tenant UI. Restore only into a verified staging database with `pnpm db:restore -- -BackupFile <dump> -TargetDatabaseUrl <staging-url> -Force`.

## Repository map

```text
apps/
  web/                 Next.js tenant-aware sales console
  api/                 NestJS API, Prisma schema/migrations, auth and guards
  agent/               FastAPI endpoints, LangGraph stages, source waterfall
packages/
  shared-types/        Shared frontend/backend contracts
docker-compose.yml     Full local service topology
docker-compose.dev.yml Local database and developer tools
```

## Current product boundary

This repository contains the configurable tenant services, source waterfall, campaign/lead pipeline, and sales workflow described above. A provider or workflow is only dynamic where the backend/API and tenant configuration implement it; adding a label in the UI alone does not create a live integration. Confirm behavior against the API, persisted tenant data, and evidence before treating a flow as complete.
