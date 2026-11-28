# INFA — Multi-Tenant B2B Sales Prospecting & Lead Intelligence Platform

INFA is a multi-organization B2B sales prospecting, enrichment, verification, and pipeline management platform powered by a **Next.js** web console, a **NestJS + Prisma (PostgreSQL)** control-plane API, and a **FastAPI + LangGraph** multi-agent research engine.

---

## Architecture

- **`apps/web`** — Next.js 14 (App Router, Tailwind CSS, TanStack Query, Zustand) frontend on port `3000`.
- **`apps/api`** — NestJS 10 + Prisma + PostgreSQL REST & WebSocket API on port `3001`.
- **`apps/agent`** — Python FastAPI + LangGraph 9-stage (`A1–A9`) discovery, enrichment, verification, and scoring service on port `8001`.
- **`packages/shared-types`** — Shared TypeScript types, enums, and tenant module definitions (`@infa/shared-types`).

---

## Multi-Tenant Role & Permission Model

Every tenant (`Organization`) has isolated users, companies, leads, campaigns, pipeline deals, and settings enforced server-side (`JwtAuthGuard`, `RolesGuard`, `ModuleAccessGuard`, and `orgId` scoping).

| Role (`UserRole`) | UI Label | Scope | Permissions |
| :--- | :--- | :--- | :--- |
| `PLATFORM_ADMIN` | **Platform Super Admin** | Global (`Platform HQ`) | Create/activate/deactivate tenant organizations, toggle per-tenant `enabledModules`, assign Company Admins, view all-tenant **Audit Center** |
| `SUPER_ADMIN` | **Company Admin** | Own `orgId` only | Manage company users & roles (cannot create `PLATFORM_ADMIN`), configure services/sources/waterfalls/scoring, access enabled modules; **no** Audit Center or cross-org access |
| `SALES_MANAGER` | **Sales Manager** | Own `orgId` only | Manage sales team workflow, launch/manage campaigns, assign leads & follow-ups, view pipeline & analytics; **no** user creation, company settings, or Audit Center |
| `RESEARCHER` | **Researcher** | Own `orgId` only | Run discovery campaigns, inspect companies/leads, manage review queue & analytics |
| `SALES_REP` | **Sales Rep** | Own `orgId` only | Work assigned leads, update statuses/notes, manage own follow-ups & pipeline deals |
| `READ_ONLY` | **Read-only** | Own `orgId` only | View Dashboard, Analytics, and own Security settings |

---

## Environment Setup (Keep `.env` Out of Git)

`.env` and `.env.local` are listed in `.gitignore` and must **never** be committed to Git.

1. Copy `.env.example` to `.env` at the repository root (`e:\sale_agents\.env`) and `apps/api/.env` if needed:
   ```bash
   cp .env.example .env
   ```
2. Configure required variables in `.env`:
   - **Database & Cache:** `DATABASE_URL`, `REDIS_URL`
   - **Auth:** `JWT_SECRET`, `JWT_REFRESH_SECRET`
   - **Services:** `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `AGENT_SERVICE_URL`
   - **LLM Providers:** `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `LLM_PROVIDER`
   - **Search & Verification:** `SERPER_API_KEY`, `TAVILY_API_KEY`, `ZEROBOUNCE_API_KEY`, `ZEROBOUNCE_API_KEY_FALLBACK`
   - **B2B Enrichment (Optional):** `APOLLO_API_KEY`, `APOLLO_API_KEY_FALLBACK`, `PROSPEO_API_KEY`, `CUFINDER_API_KEY`, `HUNTER_API_KEY`, `DATAGAMA_API_KEY`
   - **Local Platform Bootstrap (Dev Only):** `PLATFORM_BOOTSTRAP_PASSWORD` (used only by local bootstrap scripts; never commit passwords)

### Admin Account Provisioning (Local Development)

Run `pnpm --filter @infa/api db:bootstrap-admins` after configuring `PLATFORM_BOOTSTRAP_PASSWORD` in the process environment. A newly created Platform Super Admin is marked to change that initial password at first sign-in. The script never resets an existing password and does not create employee accounts.

An InfoTech Company Admin is created only if none exists. If provisioning is needed, configure `INFOTECH_ADMIN_NAME`, `INFOTECH_ADMIN_EMAIL`, and `INFOTECH_ADMIN_INITIAL_PASSWORD` in the environment; the initial password is also forced to change at first sign-in. Existing company users and passwords are preserved.

---

## Local Development & Deployment

### 1. Install Dependencies
```bash
pnpm install
```

### 2. Build Shared Types & Run Migrations
```bash
pnpm --filter @infa/shared-types build
cd apps/api
npx prisma migrate deploy
npx prisma generate
```

### 3. Build & Start Services
```bash
# 1. NestJS API (:3001)
pnpm --filter @infa/api build
cd apps/api && node dist/main.js

# 2. FastAPI Agent Service (:8001)
cd apps/agent
.venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8001

# 3. Next.js Web (:3000)
pnpm --filter @infa/web build
cd apps/web && pnpm start
```

---

## Verification Commands

```bash
# API unit tests
pnpm --filter @infa/api test

# Web lint & production build
pnpm --filter @infa/web lint
pnpm --filter @infa/web build

# Python agent tests
cd apps/agent && .venv\Scripts\python.exe -m pytest -v
```
