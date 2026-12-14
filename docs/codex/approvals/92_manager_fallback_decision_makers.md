# Slice 92 — Manager fallback for hidden leadership

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/tools/page_facts.py` expanded grounded manager-title matching for
  production, plant, factory, warehouse, distribution, procurement, supply
  chain, commercial, marketing, sales, HR, and related manager roles.
- A same-DOM/JSON-LD person block now carries `business_email` and `work_phone`
  only when the channel is present in that exact block. `merge_contact_evidence`
  preserves those fields and their source evidence.
- `apps/agent/agents/a5_dm_finder.py` carries same-block channels into the
  named DecisionMaker record. If no named executive/owner/director/CEO/MD
  candidate exists, named managers are labelled
  `is_fallback_route=true`, `fallback_channel=manager_contact`. A named
  executive prevents that fallback label. Generic company routes remain
  separate and unnamed routes are still not persisted as DecisionMakers.
- `apps/agent/tests/test_manager_fallback_decision_makers.py` adds offline
  coverage for same-block email/phone, separate-block rejection, manager
  fallback, and executive precedence.

No API/web/schema changes, database rows, keys, migrations, seeds, dependencies,
or provider calls were added.

## Verification

- Focused manager tests: `4 passed, 1 warning in 0.97s`
- Existing first-party/contact tests: `5 passed, 1 warning in 0.63s`
- Agent: `469 passed, 1 warning in 48.26s`
- API: `Test Suites: 22 passed, 22 total` · `Tests: 122 passed, 122 total` ·
  `Ran all test suites.`
- `git diff --check`: exit `0` (only LF/CRLF normalization warnings)
- Local stack health: Web `200` (`/login`), API `200` (`/api/health`), Agent
  `200` (`/health`).

## Limits / next

- This fallback only uses explicitly named managers from the company's own
  crawled pages or already-approved source evidence. It does not guess names,
  scrape private profiles, or call Google/paid search providers.
- Companies with no public person block still receive only the existing general
  business route; they remain without a named DecisionMaker.
- Live campaign rerun was not performed in this slice; existing live run
  evidence remains unchanged and no paid/Gemini calls are permitted.
