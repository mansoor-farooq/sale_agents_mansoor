# 41 — Real contact-independent company-fit pilot

**Status:** PENDING_REVIEW — operational evidence; no separate reviewer PASS.

## What was run

- Same four owner-supplied official websites were crawled in company-fit mode
  (`contact_extraction=False`, `allow_llm=False`). Contact/team paths were not
  used for this run.
- Confirmed ICP used Karachi, FMCG/Food & Beverage/Consumer Goods/Beverages,
  Manufacturer/Distributor/Exporter, the three target services, and the
  supplied operation terms.
- Claims were evaluated through the existing tenant-scoped eligibility and
  company-fit gate. No contact extraction was allowed by this run.
- Artifact: `apps/agent/bench/review/2026-12-12_fmcg_company_fit_results.json`.

## Measured output

| Site | Pages | Verified claims | Company-fit | Eligibility | Contact extraction |
|---|---:|---:|---|---|---|
| Fusion Beverages | 1 | 0 | NEEDS_EVIDENCE | NEEDS_EVIDENCE | blocked |
| National Foods | 3 | 0 | NEEDS_EVIDENCE | NEEDS_EVIDENCE | blocked |
| Shan Foods | 12 | 12 | NEEDS_EVIDENCE | NEEDS_EVIDENCE | blocked |
| Tapal Tea | 14 | 42 | NEEDS_EVIDENCE | NEEDS_EVIDENCE | blocked |

All four had `E0`, `E2`, `E5`, and `E8` safe outcomes. Tapal had a verified
Karachi city claim and passed `E3`; all companies still lacked enough direct,
ICP-matching operation/industry/business-type evidence for a `PASS`. This is a
fail-closed result, not a contact failure.

Run metrics: `96.161` seconds, paid calls `0`, Gemini calls `0`, provider ledger
empty. The separate contact pilot remains available as evidence-only output;
the confirmed campaign gate correctly prevents automatic contact work until fit
evidence is sufficient.

## Limitation

- The current confirmed ICP terms intentionally do not include product labels
  such as `tea` or `spices`, and visible first-party statements did not prove
  the requested business-type/operation terms. Do not loosen the gate or map
  product categories to ICP industries without an owner-approved policy change.
