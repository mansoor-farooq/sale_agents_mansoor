# Phase 1 Live Verification Proof

Verified at: 2026-12-10T06:08:25.993968+00:00

## Stack Verified Live
- **Web UI**: `http://localhost:3000/companies` (Next.js production server)
- **API**: `http://127.0.0.1:3001` (NestJS `POST /api/companies/website-preview`)
- **Agent**: `http://127.0.0.1:8001` (FastAPI `POST /internal/website/preview`)

## Proof Files
1. `00_agent_health.json` — Agent service `/health` response
2. `00_api_health.json` — NestJS API `/api/health` response
3. `01_auth_register_status.json` — Authenticated session creation (tokens redacted)
4. `01_companies_page_before.png` — Live Companies screen with Phase 1 card
5. `02_companies_website_preview_live.png` — Live UI screenshot after submitting `https://www.python.org`
6. `02_website_preview_response.json` — Exact API JSON response (`http_status`: 201, `paidApiCalls`: 0, `contacts_count`: 4)
7. `03_blocked_url_ui.png` — Live UI screenshot after submitting private/loopback URL `http://127.0.0.1:8001`
8. `03_blocked_url_response.json` — Exact policy rejection response (`status`: NOT_ALLOWED, `paidApiCalls`: 0)
