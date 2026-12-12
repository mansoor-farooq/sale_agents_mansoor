# 08 — Wire final evidence validation into A8

**Status:** PENDING_REVIEW. Historical Antigravity PASS was reported on 2026-12-11.

## What was done

Scope and allowed paths are in [TASK.md](../TASK.md#L811). The reported changed
files were `apps/agent/agents/a8_scorer.py`, `apps/agent/tools/evidence_shadow.py`,
and the new `apps/agent/tests/test_campaign_gemini_validation.py`. The validator
was called at final scoring only; outcomes were shadow-only and did not change
legacy score/status. Exact prior line hunks are not separately attributable in
the current consolidated tree.

## Verification recorded at the time

- `test_campaign_gemini_validation.py`: `8/8` offline tests.
- Agent: `339 passed`.
- API: `19 suites / 108 tests passed`.
- `git diff --check`: reported clean.
- Historical reviewer reported PASS.

## Next / limitations

The current continuous task addresses the prior limitation: full in-memory
multi-page source text was not available to A8 for all claims.
