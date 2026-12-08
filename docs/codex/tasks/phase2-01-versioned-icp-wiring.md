# Task: wire the owner-confirmed, versioned ICP into the shadow decision

> **Queued slice — not yet the active task.** The active task is
> [`../TASK.md`](../TASK.md). When that one passes the `evidence-engineer`
> self-review gate, this file's body is promoted into `TASK.md` and run. It is
> written now so the loop has its next condition ready.

Read [AGENTS.md](../../../AGENTS.md) and
[`../skills/evidence-engineer.md`](../skills/evidence-engineer.md) first.

**Skill:** `evidence-engineer` (the single contract — build loop, grounding,
verification, safety, evidence rules and the self-review gate).

## Why this slice

`evaluate_eligibility` already accepts a versioned `IcpPolicy`
([tools/eligibility.py:53](../../../apps/agent/tools/eligibility.py:53)) and the
decision already records `icp_id` / `icp_version`
([tools/eligibility.py:140](../../../apps/agent/tools/eligibility.py:140)). But the
shadow path never passes a real policy: `build_shadow_decision` hardcodes an empty,
**unconfirmed** `IcpPolicy()`
([tools/evidence_shadow.py:52](../../../apps/agent/tools/evidence_shadow.py:52)),
and A8 calls it with no policy
([agents/a8_scorer.py:205](../../../apps/agent/agents/a8_scorer.py:205)). So a
shadow decision can never reflect the owner-confirmed, versioned ICP. This slice
carries the policy through — nothing more.

## Scope boundary (read before you widen anything)

- **Shadow mode only.** This slice still cannot accept or reject a lead or change
  any legacy score, status, category or review reason. It only changes what the
  `evidenceShadow` audit records.
- **Exclusion wiring (E2) is a *later* slice.** Leave
  `exclusion_checked=False` in `build_shadow_decision` exactly as it is. Do not
  touch exclusion logic here.
- **Populating the policy from the API's `SavedIcp` is a *later* slice.** This
  slice reads the policy from an agent-state key; wiring the API dispatch to fill
  that key is not in scope. Until it is filled, behaviour is unchanged.

## Files you may change

1. `apps/agent/tools/evidence_shadow.py` — only `build_shadow_decision`: add an
   optional `policy` parameter and use it.
2. `apps/agent/agents/a8_scorer.py` — only the scoring run method: read the policy
   from state and pass it to `build_shadow_decision`. You may add imports for the
   symbols you use.
3. `apps/agent/tests/test_claims_eligibility.py` — **append** the new tests at the
   end. Nothing else.

Nothing else.

## Decisions (already made, do not change them)

- **Signature:** `build_shadow_decision(company, *, org_id, policy=None, now=None)`
  where `policy: IcpPolicy | None`. When `policy is None`, use `IcpPolicy()` —
  i.e. today's exact behaviour. When a policy is given, pass **that** policy to
  `evaluate_eligibility` in place of the hardcoded `IcpPolicy()`.
- **State key:** A8 reads the policy from `state.get("icp_policy")`. Parse it with
  `IcpPolicy.model_validate(...)`. If the key is absent, falsy, or invalid
  (`ValidationError | TypeError | ValueError`), fall back to `policy=None` — never
  raise, never crash scoring. A malformed policy must not block the legacy lead.
- **No defaulting a policy into existence.** An absent or unconfirmed policy stays
  unconfirmed. The system must not invent a confirmed ICP; that is the
  `grounding` "unknown stays empty" rule applied to targeting.
- Keep `exclusion_checked=False` and the claim/source parsing in
  `build_shadow_decision` unchanged.

## Existing tests that must still pass unchanged

Run `pytest -q` and confirm every currently-passing test still passes, with **no
edit to any existing test body, assertion or id**. In particular, these pin the
default (no-policy) path and must stay green exactly as written:

- `test_scorer_records_shadow_decision_without_changing_legacy_ranking` — passes
  no `icp_policy` in state, so the default unconfirmed policy still makes rule
  `E0` `UNKNOWN` and the shadow outcome `NEEDS_EVIDENCE`, and the legacy
  `status == "QUALIFIED"` / `lead_score >= 60` are untouched.
- `test_shadow_payload_rejects_unvalidated_or_foreign_claims_without_crashing`,
  `test_shadow_reports_malformed_bundles_without_blocking_legacy_scoring`,
  `test_shadow_audit_drops_raw_source_text_and_foreign_source_metadata`,
  `test_shadow_keeps_unverified_and_stale_claims_for_audit_without_using_them`
  — all call `build_shadow_decision(..., org_id=ORG, now=NOW)` with no policy and
  must behave identically.

If any of these would change, your implementation is wrong — fix the code, not the
test.

## New tests to append

Reuse the module's existing helpers (`_claim`, `_policy`, `_facts`, `NOW`, `ORG`,
`COMPANY`). Append these four tests at the end of the file:

1. **A confirmed, versioned policy flows into the shadow decision.**
   Build a company whose `raw_data["evidence_claims"]` is `_facts()` dumped to
   JSON. Call `build_shadow_decision(company, org_id=ORG, policy=_policy(id="pilot",
   version=3), now=NOW)`. Assert `decision["icp_id"] == "pilot"`,
   `decision["icp_version"] == 3`, rule `E0` result is `"PASS"`, and the outcome is
   `"NEEDS_EVIDENCE"` (exclusion is still unchecked, so it cannot be `ACCEPTED`
   this slice).

2. **The default path is unchanged when no policy is given.**
   Same company, call `build_shadow_decision(company, org_id=ORG, now=NOW)`. Assert
   `decision["icp_id"] == "UNCONFIRMED"`, `decision["icp_version"] == 1`, rule
   `E0` result is `"UNKNOWN"`, outcome `"NEEDS_EVIDENCE"`.

3. **A8 reads `state["icp_policy"]` and passes it through, without touching legacy
   ranking.** Mirror `test_scorer_records_shadow_decision_without_changing_legacy_ranking`,
   but add `"icp_policy": _policy(id="pilot", version=3).model_dump(mode="json")`
   to the state dict. Assert the lead's `metadata["evidenceShadow"]["decision"]`
   has `icp_version == 3` and `icp_id == "pilot"`, **and** the legacy
   `status == "QUALIFIED"` and `lead_score >= 60` are unchanged.

4. **A malformed `state["icp_policy"]` is ignored safely.** Same as test 3 but with
   `"icp_policy": {"version": 0}` (invalid: `version` must be `>= 1`). Assert
   scoring does not raise, the shadow decision falls back to `icp_id ==
   "UNCONFIRMED"` with rule `E0` `"UNKNOWN"`, and the legacy `status ==
   "QUALIFIED"` / `lead_score >= 60` are unchanged.

Write each as a plain `def test_...` (no shared parametrize needed). `IcpPolicy`,
`build_shadow_decision`, `evaluate_eligibility` and `LeadScoringAgent` are imported
inside the existing tests the same way — import them locally in yours to match.

## Done when

- `pytest -q` for the agent: record the pre-change count from your own run; after
  appending the 4 new tests the total is **pre-change + 4 passed, 0 failed, 0
  skipped**. (Do not assert a number you did not see — read it from your run and
  report both.)
- `cd apps/api; npx jest` is unaffected by this slice; run it and report the
  summary to show nothing regressed.
- `git diff` shows changes only in the three files above, only the lines this task
  needs, and **no change to any existing test**.
- No live provider call, no `.env` read, no new dependency, no migration or seed,
  no forbidden git command.

## Report

Files changed, the diff, the exact last lines of both test commands, and a
"what I did not do" section that explicitly names the two deferred slices
(exclusion/E2 wiring, and populating `state["icp_policy"]` from the API's
`SavedIcp`).
