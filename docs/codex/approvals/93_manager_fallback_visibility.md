# Slice 93 — Persist and show named manager fallback status

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/agents/a5_dm_finder.py` marks first-party website manager
  fallbacks as `LAYER_G_WEBSITE_MANAGER_FALLBACK`. Existing `LAYER_E_SEARCH`
  source labels remain unchanged for legacy active-search behavior.
- `apps/web/components/leads/DecisionMakerCard.tsx` displays a visible
  `Manager fallback` badge and a review warning for that marker, while keeping
  the source link and contact details visible. Unnamed general routes keep
  their existing separate presentation.
- `apps/agent/tests/test_manager_fallback_decision_makers.py` appended the
  stable marker assertion.

No schema migration, API change, DB mutation, key change, dependency, paid
provider call, or Gemini call was made.

## Verification

- Focused manager tests: `4 passed, 1 warning in 1.17s`
- Agent full: `469 passed, 1 warning in 46.63s`
- API: `Test Suites: 22 passed, 22 total` · `Tests: 122 passed, 122 total` ·
  `Ran all test suites.`
- Web typecheck: `tsc --noEmit` exit `0`
- Web build: `Compiled successfully`; `Generating static pages (25/25)`;
  exit `0` (existing React hook warnings only)
- `git diff --check`: exit `0` (only LF/CRLF normalization warnings)
- Local stack health after final restart: Web `200` (`/login`), API `200`
  (`/api/health`), Agent `200` (`/health`).

## Limits

- A manager appears only when the company's public evidence contains a grounded
  same-block name/title (and any attached channel). No private-profile or
  guessed contact lookup is attempted.
- Existing real campaign data was not rewritten or rerun in this UI visibility
  slice; the earlier live run remains unchanged and auditable.
