# 15 — Structured domain reviews in the Review Queue

**Status:** PENDING_REVIEW — implemented and locally verified on 2026-12-12;
independent audit not run.

## What was done

- `apps/api/src/leads/leads.service.ts`: `getReviewQueue` now reads only
  completed/failed `AgentJob` rows scoped by `user.orgId`, extracts structured
  `identity_resolve.domain_review_queue` metadata, ignores malformed entries,
  deduplicates rows, and returns `domainReviews` with job/campaign context,
  source URL, candidate scores, reasons, status, and approval status. No page
  text or unconfirmed domain is promoted.
- `apps/api/src/leads/leads.review.spec.ts`: appended a tenant-scope and
  malformed-metadata regression; legacy test doubles without `agentJob` keep
  the existing lead/duplicate response.
- `apps/web/lib/types.ts`: added the typed `domainReviews` response contract.
- `apps/web/app/(dashboard)/review-queue/page.tsx`: added a read-only Domains
  tab showing source records, structured candidate evidence, reasons, and the
  `PENDING_REVIEW` boundary. There is no approve/promote action in this slice.
- Scope is recorded at `docs/codex/TASK.md` Slice 5. No schema migration or
  seed was used.

## Verification output

- Focused API test: `1 suite passed; 3 tests passed`.
- Agent full suite: `358 passed, 1 warning in 45.59s`; exit 0.
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 114 passed, 114
  total`; exit 0.
- Web `pnpm build`: `Compiled successfully`; `Generating static pages
  (25/25)`; exit 0. Existing React Hook lint warnings remain.
- Web `pnpm typecheck`: `tsc --noEmit`; exit 0.
- `git diff --check`: exit 0; Git emitted existing LF/CRLF conversion warnings.

## Safety and limitations

The AgentJob query is tenant-scoped and read-only. Paid providers, Gemini,
keys, migrations, seeds, and dependencies were untouched. The UI now exposes
real structured review records, but human approval and the 150-company gold
set are still required before official-domain precision or campaign promotion
can be measured.
