# Day 7 Benchmark: fmcg_v3_review_packet_readiness

> Correction: this pre-contract artifact contained 150 pending input rows, not
> 150 validated human labels. Current `gold.csv` has zero validated rows, so
> gold-dependent KPIs below are `UNVERIFIED`.

- Seed rows: 0
- Human-labeled gold rows: 0
- Gold input rows (unverified): 150
- Discovery recall / coverage: UNVERIFIED
- Non-abstained official-domain precision: UNVERIFIED
- Official-domain abstention rate: 100.0%
- Source-backed contact yield: 20.0%
- Unsourced-contact rate: 0.0%
- Claims observed within 30 days: 100.0%
- Median claim age: 0.0 days
- Per-company latency p50 / p95: UNVERIFIED / UNVERIFIED
- End-to-end batch time: 123.156 seconds
- Paid-provider calls: 0
- Gemini calls / daily cap: 0 / 0
- Source errors / HTTP 429 / robots denied / blocked: 18 / UNVERIFIED / 0 / UNVERIFIED
- 2-percentage-point release gate: UNVERIFIED
- Regression details: baseline comparison missing: discovery_recall_pct, official_domain_precision_pct, source_backed_contact_yield_pct, unsourced_contact_rate_pct, claim_freshness_30d_pct

Metrics are calculated from supplied frozen rows only.


## KPI comparison against baseline

| KPI | Baseline | Current | Delta | Gate |
|---|---:|---:|---:|---|
| discovery_recall_pct | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| official_domain_precision_pct | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| abstention_rate_pct | UNVERIFIED | 100.0 | UNVERIFIED | UNVERIFIED |
| source_backed_contact_yield_pct | UNVERIFIED | 20.0 | UNVERIFIED | UNVERIFIED |
| unsourced_contact_rate_pct | UNVERIFIED | 0.0 | UNVERIFIED | UNVERIFIED |
| claim_freshness_30d_pct | UNVERIFIED | 100.0 | UNVERIFIED | UNVERIFIED |
| median_claim_age_days | UNVERIFIED | 0.0 | UNVERIFIED | UNVERIFIED |
| latency_p50_ms | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| latency_p95_ms | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| batch_seconds | UNVERIFIED | 123.156 | UNVERIFIED | UNVERIFIED |
| paid_provider_calls | 0 | 0 | 0.0 | MEASURED |
| gemini_calls | UNVERIFIED | 0 | UNVERIFIED | UNVERIFIED |
| gemini_daily_cap | UNVERIFIED | 0 | UNVERIFIED | UNVERIFIED |
| source_errors | UNVERIFIED | 18 | UNVERIFIED | UNVERIFIED |
| http_429s | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| robots_denied | UNVERIFIED | 0 | UNVERIFIED | UNVERIFIED |
| blocked_count | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
