# 86 — Promote leads after official-domain approval

**Status:** PENDING_REVIEW — implemented in continuous mode.

## What was done

- `apps/api/src/leads/leads.service.ts` now promotes only
  `NEEDS_REVIEW` leads belonging to the approved company and authenticated
  organization to `DISCOVERED` after domain/site/cross-reference validation.
- Existing `QUALIFIED`, `VERIFIED`, contacted, assigned, and other lifecycle
  states are not selected or overwritten. The promoted count is returned and
  recorded in the existing `DOMAIN_REVIEW_APPROVED` audit payload.
- Added `apps/api/src/leads/leads.domain-approval.sales.spec.ts` with an offline
  tenant/company/status predicate assertion.
- Updated Review Queue feedback in
  `apps/web/app/(dashboard)/review-queue/page.tsx` so the UI states that
  existing leads are now sales-visible and enrichment is a refresh action.
- No schema migration, seed/gold edit, paid/Gemini call, or existing-test edit.

## Verification

- Focused API test: `2 suites passed, 6 tests passed` (exit 0).
- API full suite: `22 suites passed, 122 tests passed` (exit 0).
- Agent full suite: `450 passed, 1 warning in 47.32s` (exit 0).
- Web typecheck: `tsc --noEmit` (exit 0).
- Web build: compiled successfully; generated static pages `25/25` (exit 0).
  Existing React hook dependency warnings remain; no new build error was
  introduced.
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.
- Runtime health after restarting web: API `200`, agent `200`, web `/login`
  `200`.

## Limitation

This promotes only existing company leads. If the approved company has zero
leads, the response still reports `requiresEnrichment: true`; enrichment remains
an explicit follow-up and no lead is fabricated.
