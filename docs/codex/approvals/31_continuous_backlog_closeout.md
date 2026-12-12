# 31 — Continuous backlog verification and human-input gate

**Status:** PENDING_REVIEW. This is a verification/closeout record; no
production source file was changed in this slice.

## What was done

- Re-ran the complete free-only agent suite after the recorded Slice 1–10
  implementation set: `369 passed, 1 warning in 45.89s`.
- Re-ran the complete API suite: `19 suites passed, 116 tests passed`.
- Re-ran web checks: `pnpm --filter @infa/web typecheck` passed; the first
  sandbox build attempt stopped at `spawn EPERM`, then the same build completed
  with elevated process permission and generated all `25/25` static pages.
- Re-ran `git diff --check`: exit 0; only existing LF/CRLF conversion warnings
  were emitted.
- Re-ran the offline frozen benchmark with
  `.venv\\Scripts\\python.exe -m bench.run_bench --variant day7`:
  `Release gate: UNVERIFIED` and `Campaign run: NOT RUN (offline frozen inputs
  only)`.

## What is next

The code-side continuous backlog (transient source forwarding, free-only graph
fixture, frozen-cohort input, domain review queue, OSM failover, preview contact
evidence, corporate-status extraction, and HQ/operating-city attribution) is
implemented and covered by the recorded offline tests. The next executable
step requires owner-provided data:

1. A human-labeled 150-company Karachi FMCG gold set.
2. Frozen result rows from a controlled campaign run, including official-domain
   decisions, source-backed contacts, claims, latency, and run metrics.

These must be supplied externally; this slice does not create or alter
`apps/agent/bench/seeds.csv` or `apps/agent/bench/gold.csv`.

## Exact verification outputs

- Agent: `369 passed, 1 warning in 45.89s` (exit 0).
- API: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116 total`
  (exit 0).
- Web typecheck: `tsc --noEmit` (exit 0).
- Web build: `Compiled successfully`; `Generating static pages (25/25)`;
  exit 0 after the sandbox-only `spawn EPERM` retry.
- Benchmark: `Release gate: UNVERIFIED`; `Campaign run: NOT RUN (offline frozen
  inputs only)` (exit 0).
- `git diff --check`: exit 0, with line-ending conversion warnings only.

## Known limitations / human input

- Precision, recall, abstention, freshness, latency, and the 2pp regression
  gate remain `UNVERIFIED` until the gold set and frozen result rows exist.
- No live paid-provider call, live Gemini call, database write, migration,
  seed, or key access was performed.
