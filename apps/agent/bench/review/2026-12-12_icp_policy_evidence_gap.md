# Confirmed ICP policy evidence gap

The company-fit pilot kept all four sites at `NEEDS_EVIDENCE` under the current
confirmed policy. The following exact visible first-party excerpts explain why
without changing the policy automatically:

- Tapal: `Tapal Tea is the largest fully Pakistani-owned tea company in
  Pakistan.`
- Tapal: `Tapal produces various popular and high quality brands of tea that
  are distributed across the length and breadth of the country through a
  network of distribution/institutions.`
- Tapal: `Tapal Tea is the market leader of branded tea in Pakistan.`
- Shan: `pioneers in Pakistan's packaged spice industry`
- Shan: `Shan Foods is the only organization in the domestic spice industry`
- Fusion: `At Fusion, we are building more than just a beverage.`
- Fusion: `we redefine the beverage industry in Pakistan.`

These excerpts are source observations, not labels. The current ICP does not
explicitly include `tea` or `spices`, and the operation matcher does not turn a
product/category sentence into an operation fact. Therefore the safe result is
`NEEDS_EVIDENCE`, with contact extraction blocked under the confirmed gate.

Owner decision required before any policy change:

1. Keep the strict policy and accept these companies as review-only; or
2. Explicitly add the desired product/industry and operation terms to the ICP,
   then rerun the same fit and contact pilots.

No policy, labels, gold rows, or company facts were changed by this note.
