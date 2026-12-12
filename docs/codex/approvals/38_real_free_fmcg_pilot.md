# 38 — Real free-only four-site FMCG pilot

**Status:** PENDING_REVIEW — operational evidence; no separate reviewer PASS.

## What was run

- Read-only crawl of the owner-supplied official URLs with
  `WebsiteAnalyzerSource`, `contact_extraction=True`, `allow_llm=False`, an
  in-memory cache/rate limiter, and `run_scope("real-free-pilot")`.
- Sites: Fusion Beverages, National Foods, Shan Foods, and Tapal Tea.
- No database write, campaign mutation, paid provider, or Gemini call was
  allowed. Domain approval was deliberately recorded as `UNKNOWN`.
- Frozen result artifact:
  `apps/agent/bench/review/2026-12-12_fmcg_free_pilot_results.json`.

## Measured output after the contact-name and excerpt guards

| Site | Pages | Contacts | Person contacts | Claims |
|---|---:|---:|---:|---:|
| Fusion Beverages | 2 | 3 | 0 | 3 |
| National Foods | 5 | 0 | 0 | 0 |
| Shan Foods | 8 | 1 | 0 | 5 |
| Tapal Tea | 4 | 3 | 0 | 11 |

Aggregate: `19` pages, `7` deduplicated contacts, `0` person contacts,
`0` unsourced contacts, and `15` retained claims with non-empty grounded
excerpts. Provider ledger was empty; paid calls and Gemini calls were both `0`.

## Benchmark report

The frozen rows were passed to `bench.run_bench` with the 150-row pending review
cohort as gold input. The report records:

- Source-backed contact yield: `75.0%`
- Unsourced-contact rate: `0.0%`
- Claims observed within 30 days: `100.0%`
- Median claim age: `0.0` days
- Abstention rate: `100.0%` because all four domain statuses remain `UNKNOWN`
- Batch time: `40.19` seconds
- Paid calls: `0`; Gemini calls: `0`
- Release gate: `UNVERIFIED`

Reports:

- `apps/agent/bench/runs/2026-12-12_real_free_fmcg_pilot.json`
- `apps/agent/bench/reports/2026-12-12_real_free_fmcg_pilot.md`

## Limitations

- This is a real website-crawl evidence run, not a labeled discovery recall
  benchmark. The 150-row gold packet still has blank human labels, so official
  domain precision and recall remain unverified.
- National Foods exposed no public contact observation in this crawl; it stays
  empty rather than inferred.
- No decision-maker was accepted after the generic event-heading guard.
