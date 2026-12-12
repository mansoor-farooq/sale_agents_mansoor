# Slice 75 — Confirmed-ICP first-party website evidence stage

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/agents/a3_research.py` now adds an in-memory
  `LAYER_G_WEBSITE` source entry whenever a confirmed ICP is active, for both
  company-fit research and post-gate contact extraction.
- No SourceConfig row is created or changed; legacy/unconfirmed campaigns keep
  their previous registry behavior.
- The regression test proves both A3 stages receive the required website code.

## Verification

- Focused propagation tests: `3 passed, 1 warning`.
- Full agent: `435 passed, 1 warning in 45.84s`.
- API: `20 suites passed, 119 tests passed`.
- Web typecheck/build were green in the same verification cycle before the DB
  compatibility slice.
- No paid API or Gemini call was made.

## Live evidence

- After direct transport and this stage fix, real first-party claims appeared
  in lead metadata: Millac (10 claims), SadaPure (60), Cherish Foods (137),
  Eatara (99); Unilever was robots-disallowed and stayed empty.
- Cherish produced grounded `industry=food`, `business_type=manufacturer`, and
  operation claims. City/ICP mismatches stayed rejected; no contacts or people
  were fabricated.
