# 01 — Day 1 provider firewall and truth baseline

**Status:** PENDING_REVIEW. Historical Antigravity PASS was reported on 2026-12-11.

## What was done

Scope and allowed files are recorded in [TASK.md](../TASK.md#L505). The recorded
implementation covers provider policy/ledger boundaries, email verification,
LLM provider routing, test harness compatibility, and empty benchmark inputs.
The Day 1 audit confirms the following source files were part of the reviewed
change: `apps/agent/tools/llm.py`, `apps/agent/tools/provider_policy.py`, and
`apps/agent/tests/test_provider_policy.py`; the original allowed-file list is
in TASK.md lines 526–547.

The historical consolidated working tree no longer retains a separately
attributable Day 1 hunk map, so exact implementation line ranges are unavailable
and are not guessed here.

## Verification recorded at the time

- Agent: `277 passed`.
- API: `19 suites / 108 tests passed`.
- Historical reviewer reported PASS. Exact duration/terminal output lines were
  not preserved in the current workspace notes.

## Next / limitations

Day 2 followed this slice. Provider behavior was verified offline with mocked
adapters; no production provider or live sales result was established.
