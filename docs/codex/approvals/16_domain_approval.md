# 16 — Human domain approval with structured cross-reference evidence

**Status:** PENDING_REVIEW — implemented and locally verified on 2026-12-12;
continuous mode did not pause for an external approval.

## What was done

- `apps/api/src/leads/dto/lead.dto.ts:182-196` adds a validated approval
  payload requiring the queued company/source, approved domain, first-party
  company URL, distinct cross-reference URL, and a note.
- `apps/api/src/leads/leads.service.ts:45-54,1130-1237` adds strict host
  normalization and `approveDomainReview`. It scopes the AgentJob and Company
  reads to `user.orgId`, permits only Super Admin/Sales Manager/Researcher,
  requires the approved host to be one of the structured A2 candidates, and
  requires the company URL to be on that host plus a different cross-reference
  host. Approval metadata is preserved in the existing
  `Company.sourcesLastChecked` JSON field and an audit event is emitted.
  Existing lead count is reported; no lead, contact, status, or score is
  created or mutated.
- `apps/api/src/leads/leads.controller.ts:66-75` exposes the tenant- and role-
  guarded `POST /leads/review-queue/domains/:jobId/approve` route.
- `apps/api/src/leads/leads.review.spec.ts:128-233` appends offline success,
  tenant-mismatch, and non-candidate-domain regressions. Existing tests were
  not edited.
- `apps/web/lib/api.ts:288-301` adds the typed approval request.
- `apps/web/app/(dashboard)/review-queue/page.tsx:15-18,129,177-185,337-441`
  adds reviewer form fields and the approval action to the Domains tab. It
  keeps non-reviewers read-only, disables approval when a malformed queue row
  has no source URL, and tells the reviewer that enrichment must be run
  explicitly after approval.
- `docs/codex/TASK.md:1151-1185` records the exact Slice 6 scope and the
  no-schema/no-fabrication boundary.

## Verification output

- Focused API: `Test Suites: 1 passed, 1 total`; `Tests: 5 passed, 5 total`;
  exit 0.
- Agent full suite: `358 passed, 1 warning in 46.95s`; exit 0. The warning is
  pytest cache permission only.
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed,
  116 total`; exit 0.
- Web `pnpm typecheck`: `tsc --noEmit`; exit 0.
- Web `pnpm build`: `Compiled successfully`; `Generating static pages (25/25)`;
  exit 0 after the malformed-row UI guard. Existing React Hook
  exhaustive-deps warnings remain.
- `git diff --check`: exit 0; Git emitted existing LF/CRLF conversion
  warnings only.
- Offline benchmark rerun: `python -m bench.run_bench --variant day7` exited
  0 and emitted `Release gate: UNVERIFIED`, `Paid-provider calls: 0`, and
  `Gemini calls / daily cap: 0 / 0`; both input files still contain headers
  only.

## Safety and limitations

No paid provider or Gemini call was made. Keys, `.env`, dependencies, schema,
migrations, seeds, and existing test bodies were untouched. Approval updates
only the existing Company domain/website and structured source metadata. It
does not automatically create leads; `requiresEnrichment` is true only when
the company has no existing leads, so the next enrichment/campaign run remains
an explicit operator action. The 150-company human gold set and frozen result
rows are still required for benchmark precision/recall and release-gate
claims; those metrics remain `UNVERIFIED`.
