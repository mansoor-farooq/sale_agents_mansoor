# 12 — Free-only end-to-end campaign graph fixture

**Status:** PENDING_REVIEW — implemented and locally verified; independent audit
not run.

## What was done

`apps/agent/tests/test_free_only_campaign_graph.py:1-247` adds a test-only
offline fixture using the existing OSM/Wikidata adapters, A2 resolver, A3
research/contact evidence, A5/A6/A7 free MX path, and A8 shadow validation.
HTTP, quota, database, and provider boundaries are mocked. The fixture asserts
source URLs, contact excerpts/timestamps, fit evidence, MX `LIKELY_VALID`,
visible Gemini `BLOCKED/PENDING_VALIDATION`, and zero paid-provider calls.
Scope is recorded at [TASK.md](../TASK.md#L1070-L1085); no production wiring
change was needed.

## Verification / open points

- Agent full suite: `357 passed, 1 warning in 44.70s`; exit 0.
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 113 passed, 113 total`;
  exit 0.
- `git diff --check`: exit 0; Git emitted LF/CRLF conversion warnings.
- No live HTTP, paid provider, Gemini, database write, migration, or seed was
  used. This proves the offline fixture path only, not live campaign yield.

## Next / limitations

Slice 13 is implemented below. A real measured campaign still needs human
review of official domains and source-backed contacts.
