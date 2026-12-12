# Slice 76 — Legacy-schema evidence persistence fallback

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/tools/db.py` now isolates only SourceDocument/Claim writes in a
  savepoint. PostgreSQL `42P01` for those optional evidence tables rolls back
  only that savepoint, preserves company/lead/contact persistence, and records
  a warning. Unrelated DB failures still raise.
- `apps/agent/orchestrator/nodes.py` exposes deduplicated
  `evidencePersistenceWarnings` in the run summary.
- Raw page text is never inserted into the fallback metadata.
- Added an offline regression test for an old schema with no SourceDocument
  table; existing tests were not edited.

## Verification

- Focused fallback test: `1 passed, 1 warning`.
- Full agent: `436 passed, 1 warning in 46.02s`.
- API: `20 suites passed, 119 tests passed`.
- Web typecheck/build remain green from the current checkout; no web files were
  changed by this slice.
- `git diff --check`: run after implementation; only normal line-ending
  warnings are expected.

## Live evidence

- The local campaign database reported `relation "SourceDocument" does not
  exist`. The fallback kept real company/lead rows writable and surfaced:
  `evidencePersistenceWarnings: Evidence tables unavailable; validated claims
  retained only in lead metadata`.
- Campaign `8dc6ff49-a537-40a8-85bc-2f2b09ba3b1e` now has 5 researched real
  companies and 5 leads, with confirmed ICP `karachi-fmcg-v3`; 0 qualified is
  honest because the observed company-fit rules did not pass for Karachi FMCG.
- Contacts/decision-makers remain 0 because only company-fit PASS rows may
  enter post-gate contact extraction. Paid calls and Gemini calls remain 0;
  Gemini is visibly BLOCKED by the default quota/policy.
