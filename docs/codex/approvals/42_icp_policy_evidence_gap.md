# 42 — Confirmed ICP policy evidence gap

**Status:** PENDING_REVIEW — operational evidence; owner policy decision needed.

## Finding

The contact-independent pilot correctly returned `NEEDS_EVIDENCE` for all four
sites under the confirmed ICP. First-party pages contain grounded product and
industry language (`tea`, `spice`, and beverage/category statements), but the
confirmed policy does not explicitly include those terms and the extractor does
not infer an operation or ICP industry from a product label.

Exact excerpts and the two safe owner options are recorded in:
`apps/agent/bench/review/2026-12-12_icp_policy_evidence_gap.md`.

## Safety result

- No automatic policy expansion was made.
- No contact extraction was allowed through the confirmed gate.
- No company fact, label, seed, gold row, paid call, or Gemini call was added.

The owner must either keep these records in review or explicitly update the ICP
terms before a new measured pilot.
