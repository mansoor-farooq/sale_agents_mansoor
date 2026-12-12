# 43 — Owner-confirmed Karachi FMCG ICP v2 rerun

**Status:** PENDING_REVIEW — measured free-only rerun complete.

## Owner decision

The confirmed Karachi FMCG benchmark ICP is version 2. It includes the exact
industry terms `tea`, `spices`, `beverages`, `food`, `biscuits`,
`confectionery`, `consumer goods`, and `FMCG`, plus operation terms
`manufacturing`, `distribution`, `packaging`, `exports`, `production`, and
`wholesale`. Employee range is unconstrained, business types remain
Manufacturer/Distributor/Exporter, target services remain FBR_INVOICING/WMS/
ORDER_BOOKING, and customer/competitor exclusions are empty and complete.

Artifact: `apps/agent/bench/review/2026-12-12_karachi_fmcg_icp_v2.json`.

## What was run

- Fit gate: company-fit mode first, using only verified first-party claims.
- Contact extraction: invoked only when the fit result was `PASS`.
- Sites: Fusion Beverages, National Foods, Shan Foods, and Tapal Tea, using
  the owner-supplied HTTPS URLs.
- Official domains stayed `UNKNOWN`; no domain was auto-approved.
- Result artifact: `apps/agent/bench/review/2026-12-12_fmcg_v2_campaign_results.json`.
- Runner helper: `apps/agent/bench/review/run_icp_v2.py`.

## Measured result

All four sites were `NEEDS_EVIDENCE`; therefore post-gate contact extraction
was correctly blocked for all four and no contacts were returned:

| Company | Fit | Rule summary | Contacts |
|---|---|---|---:|
| Fusion Beverages | NEEDS_EVIDENCE | E1/E3/E4/E4B/E6 UNKNOWN | 0 |
| National Foods | NEEDS_EVIDENCE | E1/E3/E4/E4B/E6 UNKNOWN | 0 |
| Shan Foods | NEEDS_EVIDENCE | E1/E3/E4/E4B/E6 UNKNOWN | 0 |
| Tapal Tea | NEEDS_EVIDENCE | E1/E3/E4/E6 UNKNOWN; E3 had verified Karachi/HQ and Lahore operating-city evidence but other required company-fit rules remained unknown | 0 |

The extractor retained only source-backed evidence. Tapal had verified
`company.city=Karachi` and `company.operating_city=Lahore`; Shan and Tapal
had additional source proposals, but unsupported/empty excerpts stayed
unverified and did not satisfy the gate. No company fact was inferred from a
brand or product label.

Run metrics: 92.2 seconds batch time, 0 paid-provider calls, 0 Gemini calls,
0 source errors, 0 rate-limit events, 0 robots-denied events, and an empty
provider ledger. Since no company passed, post-gate contact pages were not
crawled in this run.

## Benchmark output

- JSON: `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot_v2.json`
- Markdown: `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot_v2.md`
- Seed rows: 0.
- Human-labeled gold rows: 150 review rows, all still blank/pending.
- Discovery recall: `0.0%` from frozen inputs; not a measured real-campaign
  recall claim.
- Non-abstained official-domain precision: `UNVERIFIED`.
- Official-domain abstention: `100.0%`.
- Source-backed contact yield: `0.0%` (no fit-passed company).
- Unsourced-contact rate: `UNVERIFIED`.
- Claim freshness/latency KPIs: `UNVERIFIED` except batch time `92.2s`.
- Paid-provider calls: `0`; Gemini calls/cap: `0/0`.
- Two-percentage-point release gate: `UNVERIFIED` because human labels and a
  comparable frozen baseline are still missing.

## Verification

- Agent: `395 passed, 1 warning in 48.03s` (exit code 0).
- API: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116 total`
  (exit code 0).
- `git diff --check`: exit code 0; only existing LF/CRLF conversion warnings.

## Open inputs

The 150-company Karachi FMCG review cohort still needs human official-domain
labels and frozen result rows. Until those are supplied, precision, recall,
and the release gate must remain `UNVERIFIED`. No seed/gold file was edited.
