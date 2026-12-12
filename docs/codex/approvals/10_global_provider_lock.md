# 10 — Global free-only provider lock

**Status:** PENDING_REVIEW. The recorded implementation report is in
[TASK.md](../TASK.md#L889); this turn has not re-run its post-code independent audit.

## What was done

Reported files include `apps/agent/tools/provider_policy.py`,
`apps/agent/tests/conftest.py`, new `test_free_only_provider_lockdown.py`,
`apps/agent/sources/layer_k_places.py`, `apps/agent/sources/waterfall.py`, and
campaign API service/spec. `FREE_ONLY_LOCKDOWN=True` blocks the 12 paid
providers; Google Places campaign flags/source-layer K are blocked; Gemini is
reserved for quota-gated final evidence validation.

## Verification recorded at the time

- Agent: `350 passed, 1 warning in 61.07s (0:01:01)`.
- API: `Test Suites: 19 passed, 19 total`; `Tests: 113 passed, 113 total`.
- Web typecheck: exit 0.
- Web build: compiled; static pages `25/25`; exit 0 after a sandbox EPERM retry.
- `git diff --check`: exit 0 with line-ending warnings.
- A later Antigravity pre-code review passed. This log does not claim the
  requested post-code review was run here.

## Next / limitations

Slice 11 adds transient source forwarding. Live providers/Gemini remain unused.
