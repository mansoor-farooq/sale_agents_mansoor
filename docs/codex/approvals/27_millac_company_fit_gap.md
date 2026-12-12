# Operational probe 27 — Millac company-fit evidence gap

Status: `PENDING_REVIEW`

## Observed deterministic claims

- Homepage first-party claim: `Address Head Office ... Karachi` →
  `company.city=Karachi`.
- About page first-party claims: `Located in suburban agricultural area of
  Lahore` → `company.city=Lahore`, and the repeated head-office address →
  `company.city=Karachi`.
- Wikidata independently reports industry `food industry`.
- The current deterministic page extractor did not emit a validated
  `operation`, `business_type`, or `entity_type` claim from the fetched pages.

## Decision

The evidence is insufficient for a confirmed ICP company-fit `PASS`; the lead
must remain `NEEDS_EVIDENCE` until a direct, validated company operation/role
statement is available. No contact extraction should be promoted solely from
the broad Wikidata industry label. This preserves the unknown-stays-empty rule.

## Next

If owner wants higher FMCG hit-rate, add a separately scoped extractor slice
for additional direct subject-predicate patterns with offline positive and
third-party/negation regressions. Do not loosen the current gate implicitly.
