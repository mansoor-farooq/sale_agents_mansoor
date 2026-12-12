# Operational probe 30 — Millac HQ/operating-city validation

Status: `PENDING_REVIEW`

After Slice 10, the same two Millac first-party pages were fetched again and
run through deterministic claim validation and confirmed-ICP eligibility.

## Result

- Verified claims included `company.city=Karachi`,
  `company.operating_city=Lahore`, and `company.entity_type=Company`.
- `E3`: `PASS` (`Matches ICP`) through the operating-city match.
- `E8`: `PASS` (`Used claims are current and non-conflicting`).
- `E1`, `E4`, `E4B`, and `E6` remained `UNKNOWN` because current operation,
  industry, business-type, and operational-fit evidence were not all directly
  verified by the deterministic page extractor.
- Overall decision: `NEEDS_EVIDENCE`; contact extraction remained blocked.
- Paid API calls: `0`; Gemini calls: `0`; database writes: `0`.

This confirms the false HQ/regional city conflict was removed without weakening
the evidence gate.
