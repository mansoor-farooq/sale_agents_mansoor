# Slice 72 — Owner-confirmed campaign ICP policy wiring

Status: `PENDING_REVIEW`

## What changed

- `apps/api/src/campaigns/campaigns.service.ts` now accepts an explicit
  `config.icp_policy` only when the authenticated creator is `SUPER_ADMIN` and
  the policy is explicitly `confirmed=true`.
- The API validates `id`, integer `version`, string-list criteria, employee
  bounds, and `named_person_required`, then snapshots only those fields into
  the campaign config and agent dispatch payload.
- Malformed/unconfirmed policies fail closed before campaign creation. A
  `SALES_MANAGER` cannot submit an owner-confirmed policy.
- Existing `icpId`/SavedIcp snapshot behavior is unchanged. This slice does
  not create, update, or delete any SavedIcp row when using the explicit policy.

## Tests and verification

- Focused Jest: `npx jest --runInBand src/campaigns/campaigns.policy.spec.ts` →
  `1 suite passed, 3 tests passed`.
- Agent: `.venv\Scripts\python.exe -m pytest -q` → `429 passed, 1 warning in
  45.79s`.
- API: `npx jest --runInBand` → `Test Suites: 20 passed, 20 total`; `Tests:
  119 passed, 119 total`.
- Focused agent regression for the follow-on propagation fix: `2 passed`.
- `git diff --check`: run after implementation; existing generated artifacts
  may still report their historical line-ending warnings only.

## What is next

- Run one bounded Karachi FMCG campaign with this explicit owner-confirmed
  policy and free OSM/Wikidata sources; verify company-fit PASS/UNKNOWN,
  service opportunities, contacts, decision makers, and zero paid/Gemini
  calls.
- Human domain approval remains required before any Review Queue candidate is
  promoted to the sales list.

## Limitations

- No company facts are inferred from policy terms. First-party observed claims
  remain the only basis for eligibility and contact extraction.
- Bounded live campaign `8dc6ff49-a537-40a8-85bc-2f2b09ba3b1e` was created with
  Karachi FMCG v3 policy (`confirmed=true`, version 3, explicit industry and
  operations) and only OSM/Wikidata requested. The first execution completed
  `PARTIAL`: 5 real Wikidata companies and 5 review leads were saved, but the
  fit gate was `UNCONFIRMED` because the agent graph state schema dropped
  `icp_policy`; therefore 0 qualified, 0 contacts, and 0 decision makers.
- The state propagation bug is fixed in Slice 73. A same-id re-dispatch was
  attempted without creating another campaign row; this verification run
  failed visibly because both free source endpoints were unreachable from the
  local environment (`LAYER_J_OSM` and `LAYER_L_WIKIDATA` connection errors).
  No paid provider or Gemini call was made. The original run's provider ledger
  remained `paid=0`, `Gemini=0` with Gemini policy-block visible.
- Because the source network was unavailable on the rerun, post-fix live
  company-fit/contact acceptance is not claimed. A fresh bounded run is still
  required when OSM/Wikidata connectivity is available.
