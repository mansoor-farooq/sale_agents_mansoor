# 09 — Wire OSM and Wikidata into campaigns

**Status:** PENDING_REVIEW. Historical approval was reported; independent
verification output is not retained in this workspace note.

## What was done

Scope is in [TASK.md](../TASK.md#L852). Reported allowed files included campaign
API/UI wiring, `apps/agent/tools/source_guard.py`, `apps/agent/sources/waterfall.py`,
and offline tests in `test_campaign_public_source_wiring.py`. OSM/Wikidata remain
opt-in and tenant policy/kill-switch states are preserved.

## Verification

Exact historical `pytest`, Jest, typecheck, and build terminal outputs were not
provided in the retained audit excerpt; no counts are inferred. The current
continuous Slice 2 will exercise this route offline end to end.

## Next / limitations

Global free-only provider lock followed. Live discovery recall and live source
availability remain unverified.
