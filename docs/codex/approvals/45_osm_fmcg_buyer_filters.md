# Slice 45 — OSM FMCG buyer-focused filters

Status: PENDING_REVIEW (implemented; live free-source probe completed)

## What was done

- Updated `apps/agent/sources/layer_j_osm.py` to map FMCG/food/beverage/consumer-goods terms to industrial food production, craft food, wholesale/distribution, shop wholesale, and works tags while preserving unrelated legacy filters.
- Added offline regression coverage in `apps/agent/tests/test_osm_fmcg_filters.py`.
- Saved live free-only probe output in `apps/agent/bench/review/2026-12-12_osm_karachi_fmcg_candidates.json`.

## Verification

- Focused OSM tests: `6 passed`.
- Agent suite: `402 passed, 1 warning`.
- API suite: `19 suites, 116 tests passed`.
- `git diff --check`: exit code `0` (existing line-ending warnings only).

## Live probe and limits

The Karachi OSM probe returned `0` candidate rows and `4` visible provider errors (timeouts/invalid JSON); no paid provider or Gemini call occurred. No company was fabricated or saved. The source errors remain in the artifact and provider ledger.

## Next

Slice 46 reruns the owner-confirmed Karachi FMCG v3 policy with safe singular/plural comparison and the verified `nfoods.com` candidate.
