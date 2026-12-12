# Day 7 Benchmark: frozen_real_probe

- Seed rows: 0
- Human-labeled gold rows: 0
- Discovery recall / coverage: UNVERIFIED
- Non-abstained official-domain precision: UNVERIFIED
- Official-domain abstention rate: 100.0%
- Source-backed contact yield: 80.0%
- Unsourced-contact rate: 0.0%
- Claims observed within 30 days: UNVERIFIED
- Median claim age: UNVERIFIED
- Per-company latency p50 / p95: UNVERIFIED / UNVERIFIED
- End-to-end batch time: UNVERIFIED
- Paid-provider calls: 0
- Gemini calls / daily cap: 0 / 0
- Source errors / HTTP 429 / robots denied / blocked: 4 / 0 / 1 / 0
- 2-percentage-point release gate: UNVERIFIED
- Regression details: baseline comparison missing: discovery_recall_pct, official_domain_precision_pct, source_backed_contact_yield_pct, unsourced_contact_rate_pct, claim_freshness_30d_pct

Metrics are calculated from supplied frozen rows only.
Provide a human-labeled 150-company Karachi FMCG gold set and frozen campaign result rows.

## KPI comparison against baseline

| KPI | Baseline | Current | Delta | Gate |
|---|---:|---:|---:|---|
| discovery_recall_pct | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| official_domain_precision_pct | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| abstention_rate_pct | UNVERIFIED | 100.0 | UNVERIFIED | UNVERIFIED |
| source_backed_contact_yield_pct | UNVERIFIED | 80.0 | UNVERIFIED | UNVERIFIED |
| unsourced_contact_rate_pct | UNVERIFIED | 0.0 | UNVERIFIED | UNVERIFIED |
| claim_freshness_30d_pct | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| median_claim_age_days | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| latency_p50_ms | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| latency_p95_ms | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| batch_seconds | UNVERIFIED | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| paid_provider_calls | 0 | 0 | 0.0 | MEASURED |
| gemini_calls | UNVERIFIED | 0 | UNVERIFIED | UNVERIFIED |
| gemini_daily_cap | UNVERIFIED | 0 | UNVERIFIED | UNVERIFIED |
| source_errors | UNVERIFIED | 4 | UNVERIFIED | UNVERIFIED |
| http_429s | UNVERIFIED | 0 | UNVERIFIED | UNVERIFIED |
| robots_denied | UNVERIFIED | 1 | UNVERIFIED | UNVERIFIED |
| blocked_count | UNVERIFIED | 0 | UNVERIFIED | UNVERIFIED |
