# Slice 83 — Correct stale pre-contract benchmark artifacts

Status: `PENDING_REVIEW`

## What changed

Four tracked Day 7 run/report pairs were generated before the human-gold input
contract and stated `Human-labeled gold rows: 150`. They have been corrected
without deletion:

- `fmcg_v3_review_packet_readiness`
- `real_free_fmcg_pilot_v2`
- `real_free_fmcg_pilot`
- `reviewed_packet_smoke`

Each JSON now records `gold_count=0`, `gold_input_rows=150`,
`gold_input_status=UNVERIFIED`, and the reason that current `gold.csv` has zero
validated rows. The markdown reports contain the same correction banner and no
longer report `discovery_recall_pct`/coverage as a measured `0.0` value.

## Verification

- All four JSON files parse successfully.
- `git diff --check` exits `0` (normal line-ending warning only).
- No code, database, seed/gold row, provider call, or dependency changed.

## Limitation

The original 150-row packet remains available as pending review evidence, but
it is not a human-labelled gold set. A real 150-company Karachi FMCG packet
with owner labels is still required.
