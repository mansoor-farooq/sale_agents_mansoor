# Secure Company Workspace Plan

This plan hardens the company-facing workspace so a Company Admin can complete
normal sales administration without seeing controls that can change provider
routing, budgets, scoring, cache state, audit retention, modules, or other
platform configuration. The browser is treated as a convenience layer only;
the API, signed session, active organization, role, and module checks remain the
security boundary.

## Scope

### In scope

- A small, explicit role-to-route and role-to-action allowlist.
- Company Admin visibility limited to team users, company services, sales
  modules, and safe account password controls.
- Platform-only access for organizations, modules, audit logs, retention,
  provider governance, budgets, waterfalls, scoring, cache operations, and
  backup/restore operations.
- Fail-closed loading and authorization behavior before page content renders.
- Branded standard 404 handling for unknown and intentionally concealed routes.
- Backend guards and negative tests that cannot be bypassed by changing URLs or
  sending direct API requests.

### Out of scope

- No new tenant, role, employee, or fake sales data.
- No change to lead discovery, provider credentials, campaign logic, or data
  model in this hardening phase.
- No browser-visible database backup/restore console. Infrastructure operators
  continue to use the separate database backup workflow.

## Target permission model

| Capability | Platform Super Admin | Company Admin | Sales Manager | Researcher / Sales Rep / Read-only |
| --- | --- | --- | --- | --- |
| Companies, modules, activation | All tenants | Own tenant context only | No | No |
| Team users and company roles | All tenants | Own company; never `PLATFORM_ADMIN` | No | No |
| Company services | Global catalog and assignment | Own services only | Read/use | Read/use where workflow requires |
| Sources and provider governance | Full | Hidden and API-denied | Hidden/read-only only if explicitly needed | Hidden |
| Waterfalls and provider budgets | Full | Hidden and API-denied | Run approved workflows only | No configuration |
| Scoring configuration | Full | Hidden and API-denied | Read/use | Read/use where needed |
| Cache clearing | Full operational control | Hidden and API-denied | No | No |
| Audit logs and retention | All tenants | No | No | No |
| Database backup/restore | Infrastructure operator only | No | No | No |
| Own password | Yes | Yes | Yes | Yes |
| MFA/session administration | Yes | Hidden by default in company workspace | Hidden by default | Hidden by default |

If the product later requires mandatory MFA for every user, expose only an
enrollment prompt and policy status; do not expose tenant-wide MFA or session
administration to Company Admins.

## Route contract

### Company Admin allowlist

Company Admin may open the dashboard, enabled sales modules, `/settings/users`,
`/services`, and `/settings/security` for their own password. The route guard
must not use a broad `/settings` prefix for this role.

### Platform-only routes

`/organizations`, `/audit-center`, source governance, waterfalls, scoring,
cache operations, audit retention, and infrastructure backup/restore are
Platform Admin or infrastructure surfaces. A Company Admin who guesses one of
these URLs receives the branded not-found response and the API still rejects
the request.

### Unknown routes

Use Next's standard `not-found` boundary with the product's existing visual
language. Do not add a custom catch-all route or a menu link for arbitrary
paths. The response should not reveal whether a concealed administrative route
exists.

## Security rules

1. Load and validate `/auth/me` before rendering protected page content. While
   identity is unknown, render a neutral loading state; never mount a sensitive
   form before authorization is known.
2. Keep `httpOnly` signed access/refresh cookies and verify the token, active
   user, active organization, role, and organization ID in the API.
3. Derive tenant scope from the authenticated session. Ignore organization IDs
   supplied by a browser when the route is company-scoped.
4. Apply role and module guards to every sensitive API method. Hiding a sidebar
   item is not authorization.
5. Return a neutral not-found response for concealed UI routes while retaining
   explicit audit entries for denied administrative API attempts.
6. Never display password hashes, raw provider keys, refresh tokens, backup
   files, or MFA secrets after setup.
7. Keep destructive or high-impact actions behind explicit confirmation,
   bounded inputs, audit logging, and an operational rollback path.

## Implementation sequence

[ ] Replace the broad Company Admin settings prefix with an explicit route
allowlist in the dashboard guard.

[ ] Split account security from administrative security: keep password change
available to every authenticated user; hide tenant MFA/session administration
from Company Admins unless a later MFA policy explicitly enables it.

[ ] Align auth-controller role decorators with the chosen MFA policy. The
current UI and service layer mention Platform Admin MFA while the controller
decorators currently name only `SUPER_ADMIN`; this must become one consistent
contract.

[ ] Restrict source, waterfall, scoring, cache, retention, organizations, and
backup operations in backend controllers/services as well as in navigation.

[ ] Add the branded `app/not-found.tsx` boundary and make unauthorized known
routes fail closed without leaking administrative route names.

[ ] Add route and API negative tests for every role: guessed URL, disabled
module, inactive organization, cross-tenant ID, missing signature, expired
session, and direct mutation request.

[ ] Add a role-permission matrix to release checks and run lint, typecheck, API
tests, route probes, and a signed-session smoke test before release.

[ ] Roll out behind the existing role model, verify Platform Admin and Company
Admin separately, then push the change only after the negative tests pass.

## Verification matrix

| Check | Expected result |
| --- | --- |
| Company Admin opens Team Users | User page only; no settings tabs or sensitive controls |
| Company Admin guesses `/settings/sources` | Branded not-found; API mutation rejected |
| Company Admin calls cache clear directly | `403`/neutral denial; no cache change |
| Company Admin calls audit API | `403`; denied attempt is auditable |
| Sales Rep opens Company Services | Not found or read-only response according to the product contract |
| Platform Admin opens organizations/audit | Allowed and tenant-independent |
| Token has wrong `orgId` | Request rejected; no cross-tenant data returned |
| No or invalid cookie | Protected route redirects to login; API returns `401` |
| Unknown URL | Product-themed 404 with no internal route details |

## Rollback and recovery

Keep the previous route allowlist and controller policy in the release commit.
If a legitimate workflow is blocked, temporarily restore only the specific
allowlisted capability, add a regression test for it, and do not broaden the
entire `/settings` prefix. Database backups remain infrastructure-managed and
are restored through the separate documented process.

## Current audit notes

- The current Team Users and Security screens were made standalone in the last
  UI fix.
- The current dashboard role map still contains a broad `/settings` prefix for
  `SUPER_ADMIN`; this plan replaces that with explicit routes.
- The current API already protects audit APIs with Platform Admin roles, but
  settings and waterfall endpoints require a narrower final contract.
- The current middleware provides a cookie gate; API signature and tenant
  validation remain authoritative and must be covered by negative tests.
