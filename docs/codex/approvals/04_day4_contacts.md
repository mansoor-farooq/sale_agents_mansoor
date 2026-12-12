# 04 — Day 4 evidence-first contacts

**Status:** PENDING_REVIEW. Historical Antigravity PASS was reported on 2026-12-11.

## What was done

Scope and allowed files are in [TASK.md](../TASK.md#L648) and lines 667–676.
Reviewed files included `apps/agent/tools/crawler.py`,
`apps/agent/tools/page_facts.py`, `apps/agent/sources/layer_g_website.py`, and
`apps/agent/tests/test_evidence_first_contacts.py`. Reported behavior enforced
official-host routes, crawl policy/robots, fetch provenance, same-block person
and title pairing, and contact deduplication. Historical hunk ranges are not
available separately.

## Verification recorded at the time

- `test_evidence_first_contacts.py`: `8/8` offline tests.
- Agent: `305 passed`.
- API: `19 suites / 108 tests passed`.
- Historical reviewer reported PASS.

## Next / limitations

Day 5 freshness/throughput followed. These tests establish mocked crawl
boundaries, not actual contact yield or a person's current employment.
