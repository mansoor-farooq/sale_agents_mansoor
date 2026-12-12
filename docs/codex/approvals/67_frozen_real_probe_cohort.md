# Slice 67 — Frozen real probe cohort for KPI measurement

Date: 2026-12-12 (Asia/Karachi)
Status: PENDING_REVIEW — benchmark run completed; human gold gate remains open.

## Cohort

Five real Wikidata candidates from the read-only probe were frozen as result
rows with explicit source URLs and first-party contact excerpts. Domain status
remains `UNKNOWN` for every row because resolver `PASS` is review evidence, not
human approval. No row was added to `seeds.csv` or `gold.csv`.

The cohort contains source-backed contact evidence for four companies and a
robots-blocked Unilever row with no contacts. The frozen rows preserve the
Millac Foods named contact excerpt for Sajjad Hussain without promoting him to
a persisted decision-maker.

## Benchmark output

Command:

```text
python -m bench.run_bench --variant frozen_real_probe \
  --results bench/review/2026-12-12_frozen_real_probe_cohort.json \
  --baseline bench/runs/2026-12-11_day1.json
```

Output:

```text
Release gate: UNVERIFIED
Campaign run: NOT RUN (offline frozen inputs only)
```

Measured from real frozen rows:

```text
official-domain abstention: 100.0%
source-backed contact yield: 80.0%
unsourced-contact rate: 0.0%
paid provider calls: 0
Gemini calls: 0
source errors: 4
robots denied: 1
```

Recall, official-domain precision, freshness, latency, and the 2pp release gate
remain `UNVERIFIED` because there are zero human-labeled gold rows and no frozen
latency timestamps. This is the intended honest result.

## Files and safety

- Input: `apps/agent/bench/review/2026-12-12_frozen_real_probe_cohort.json`
- JSON report: `apps/agent/bench/runs/2026-12-12_frozen_real_probe.json`
- Markdown report: `apps/agent/bench/reports/2026-12-12_frozen_real_probe.md`

No DB writes, campaign rerun, migrations, seeds, paid calls, Gemini calls, or
existing-test edits were made.
