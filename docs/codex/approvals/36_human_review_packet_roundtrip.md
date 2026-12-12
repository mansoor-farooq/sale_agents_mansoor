# 36 — Human-review packet round-trip

**Status:** PENDING_REVIEW — implemented; independent reviewer has not issued a
separate PASS.

## What was done

- Extended `apps/agent/bench/review_cohort.py` with strict validation for
  already-exported review rows. The validator requires an approved source,
  explicit source URL, complete provenance metadata, matching website/domain
  values, `PENDING_HUMAN_REVIEW`, and blank human-label fields.
- Added `load_review_packet()` for the exporter’s own JSON envelope. The CLI
  now detects that envelope and converts it directly to CSV instead of trying
  to treat review rows as raw source candidates.
- `write_review_rows()` validates every row before writing and continues to
  reject explicit `seeds.csv` / `gold.csv` output paths.
- Appended three offline regressions in
  `apps/agent/tests/test_review_cohort.py`: JSON-to-CSV round-trip, blank-label
  preservation, and rejection of tampered status/labels.
- Generated the reviewer packet
  `apps/agent/bench/review/2026-12-12_karachi_review_cohort.csv` from the
  existing 150-row JSON artifact. It contains 150 pending rows and zero labels.

## Verification

- Focused: `15 passed, 1 warning in 0.58s` (exit 0).
- Agent full suite: `388 passed, 1 warning in 45.13s` (exit 0).
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116
  total` (exit 0).
- CSV artifact validation: `rows=150 pending=150 nonblank_labels=0`.
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.
- No web files changed, so web typecheck/build were not rerun.
- No paid provider, Gemini, database, migration, seed, or key access was used.

## What is next / limitations

- The CSV is a human-review input packet only. It does not assert official
  domains, Karachi relevance, FMCG fit, or any gold label.
- The owner/reviewer must fill the four label fields with evidence-backed
  decisions and separately provide frozen campaign result rows before the Day 7
  KPI report can move from `UNVERIFIED`.
