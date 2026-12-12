# Slice 68 — Real-page attribution audit for remaining NEEDS_EVIDENCE rows

Date: 2026-12-12 (Asia/Karachi)
Status: PENDING_REVIEW — evidence audit completed; no code or DB change.

## Findings

Millac Foods has first-party dairy/company context and a Lahore production-plant
reference, but the `Manufactures` wording appears in a historical timeline. No
current first-party Karachi manufacturing/distribution/export sentence was
observed. Certification text establishes company classification only. Keeping
E1/E4/E6 evidence-gated is therefore correct.

Cherish Foods has first-party frozen-food/manufacturer and processing text, but
the fetched pages did not provide a first-party Karachi company-city statement.
Cities in customer testimonials (`Lahore`, `Karachi`) are third-party facts and
were correctly excluded from company.city. The company remains rejected by the
Karachi ICP rather than being promoted from testimonial text.

Exact excerpts and rule dispositions are preserved in
`apps/agent/bench/review/2026-12-12_real_page_attribution_audit.json`.

## Safety

No extraction/eligibility rule was weakened, no contacts or leads were persisted,
and paid/Gemini calls were `0`. No campaign rerun, DB write, seed/gold edit, or
existing-test edit occurred. `git diff --check` remains clean apart from normal
LF/CRLF conversion warnings.
