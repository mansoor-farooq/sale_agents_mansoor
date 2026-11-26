# INFA Super Admin Security & Audit Center

## 1. Access Control & Authorization
- **Strict Super Admin Restriction:** All Audit Center endpoints (`/api/audit/*`, `/api/leads/:id/audit`) enforce `@Roles(UserRole.SUPER_ADMIN)` at the controller layer **and** explicit `actor.role === UserRole.SUPER_ADMIN` checks in the service layer (`AuditService`, `LeadsService`).
- **UI & Bundle Isolation:** Non-Super Admin users (`SALES_MANAGER`, `RESEARCHER`, `SALES_REP`, `READ_ONLY`) do not see the Audit Center sidebar item, cannot load audit data, and receive a `403 — Super Admin Access Required` screen on direct navigation to `/audit-center` or `/settings/audit`.
- **No Ghost Accounts or Plaintext Credentials:** All accounts are visible in user management and audited. Passwords, password hashes, session tokens, API keys, MFA secrets, and recovery tokens are never exposed in API responses, UI screens, logs, or exports.

## 2. Authentication, Password Change & TOTP MFA
- **TOTP MFA (`RFC 6238`):** Super Admins can enroll an authenticator app under `/settings/security` (`POST /api/auth/mfa/setup` -> `POST /api/auth/mfa/enable`). `User.mfaSecret` is encrypted at rest using AES-256-GCM before persistence.
- **Two-Step Login Challenge:** Accounts with `mfaEnabled = true` receive a 5-minute `mfaRequired` challenge token and must complete `POST /api/auth/mfa/verify-login` before auth cookies are issued.
- **Password Change & Recovery:**
  - `POST /api/auth/change-password` requires current password confirmation (plus TOTP code when MFA is enabled) and revokes prior tokens without logging credentials.
  - `POST /api/users/:id/initiate-recovery` allows a Super Admin to generate a hashed reset token (`1h` expiry) without displaying or returning plaintext secrets.
- **Session Revocation:** `POST /api/auth/revoke-sessions` records a `revoked-before` cutoff timestamp checked by `JwtStrategy` and `AuthService.refresh`.

## 3. Event Coverage & Redaction
Captured server-side in `AuditLog`:
- **AUTH:** `USER_LOGIN_SUCCESS`, `USER_LOGIN_FAILED`, `USER_MFA_CHALLENGE_FAILED`, `USER_MFA_ENABLED`, `USER_MFA_DISABLED`, `USER_LOGOUT`, `TOKEN_REFRESHED`, `SESSIONS_REVOKED`, `PASSWORD_CHANGED`, `PASSWORD_RESET_REQUESTED`, `PASSWORD_RESET_COMPLETED`
- **USER_SECURITY:** `USER_CREATED`, `USER_UPDATED`, `USER_ROLE_CHANGED`, `USER_ACTIVATED`, `USER_DEACTIVATED`, `USER_DELETED`, `USER_DETAILS_VIEWED`, `ADMIN_USER_RECOVERY_INITIATED`
- **GOVERNANCE, ICP, WATERFALLS & WORKBENCH:** `SOURCE_CONNECTOR_PAUSED`, `SOURCE_KILL_SWITCH_ENABLED`, `SOURCE_KILL_SWITCH_CLEARED`, `SOURCE_INCIDENT_RESUMED`, `ICP_CREATED`, `ICP_UPDATED`, `ICP_DELETED`, `COMPANY_SIGNAL_RECORDED`, `WATERFALL_CREATED`, `WATERFALL_VERSION_CLONED`, `PROVIDER_BUDGET_UPDATED`, `WATERFALL_DRY_RUN`, `WATERFALL_SAMPLE_EXECUTED`, `LEAD_REVIEW_RESOLVED`, `SALES_TASK_CREATED`, `SALES_TASK_UPDATED`, `DEAL_CREATED`, `DEAL_UPDATED`, `SUPPRESSION_ADDED`, `SUPPRESSION_REMOVED`
- **BUSINESS_RECORD & ADMIN_CONFIG:** Mutating API actions (`AuditInterceptor` + explicit lead/company/campaign/settings services) with `correlationId` (`X-Request-Id`), `affectedFields`, and deep-redacted `previousValue` / `newValue`.
- **WebSocket Org Isolation:** Socket.IO `/agents` gateway enforces JWT cookie/Bearer verification on handshake, checks `auth:revoked-before`, verifies campaign ownership, and scopes broadcasts strictly to `dashboard:<orgId>` and `campaign:<id>`.
- **ACCESS_DENIED:** Recorded when an authenticated user hits a forbidden resource (`403`).
- **AUDIT_ACCESS & EXPORT:** `AUDIT_OVERVIEW_VIEWED`, `AUDIT_LOG_VIEWED`, `AUDIT_EVENT_VIEWED`, `AUDIT_USER_TIMELINE_VIEWED`, `AUDIT_EXPORTED` (requires explicit `reason`), `AUDIT_RETENTION_UPDATED`, `AUDIT_RETENTION_CLEANUP`.

## 4. Immutability, Retention & Known Limitations
- **Database Append-Only Trigger (`0002_audit_immutability`):** PostgreSQL trigger `prevent_audit_log_mutation()` blocks all `UPDATE` operations on `"AuditLog"` and blocks `DELETE` unless `SET LOCAL app.audit_retention_purge = 'on'` is set inside the retention cleanup transaction.
- **Retention:** Default `365` days (configurable `30–3650` days by `SUPER_ADMIN`). Cleanup deletes only records strictly older than the configured retention window and logs `AUDIT_RETENTION_CLEANUP`.
- **Limitations:**
  - Client-side UI interactions that do not invoke a backend API (e.g., local filter typing before query, browser tab switches) are intentionally not tracked; only server-verified actions and Audit Center queries/exports are logged.
  - Email delivery (SMTP) is not wired in this environment; password recovery records the hashed token and expiry in DB and logs the event without emailing or exposing the raw token.
  - Database-superusers on the host OS retain PostgreSQL DDL privileges outside application database triggers; production deployments should restrict DB role privileges and use off-host encrypted backups.