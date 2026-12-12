# 11 — Transient in-memory A3 → A8 source forwarding

**Status:** PENDING_REVIEW. Implemented and locally verified on 2026-12-12;
independent audit not run.

## What was done

Current-turn additions (line references are in the working tree):

- `apps/agent/models/company.py:90`: private, non-serialized
  `_transient_source_documents` carrier.
- `apps/agent/tools/claims.py:152-222`: `build_page_evidence` returns validated
  `SourceDocument` objects alongside metadata-only serialized source records.
- `apps/agent/sources/layer_g_website.py:295-300`: gathers transient documents
  from deterministic and opt-in grounded extraction into the private carrier;
  cache payload is still selected only from the explicit cache allowlists.
- `apps/agent/agents/a3_research.py:54-155,208-287`: forwards source documents
  through top-level in-memory state for both company and contact research, then
  removes them from each `EnrichedCompany` before model serialization.
- `apps/agent/orchestrator/state.py:28`: types the transient state field.
- `apps/agent/agents/a8_scorer.py:232,284-286`: gives A8 the matching
  `SourceDocument` instances before the existing deterministic validator.
- `apps/agent/orchestrator/nodes.py:347-350`: clears the transient state map
  immediately after A8; `:512-520` and `:599-606` also clear it on halted and
  failure returns so interrupted runs cannot retain page text in state.
- New offline regressions:
  `apps/agent/tests/test_transient_a3_a8_sources.py:120-184` cover multi-page
  forwarding, a post-2000-character quote, serialization absence, and halt
  cleanup.
- Scope recorded at `docs/codex/TASK.md:1037-1068`.

Key behavior: source objects keep complete text only in memory; serialized
`evidence_sources` remain text-free. The test uses mocked quota/Gemini, two
same-host pages (`/about`, `/contact`), and a validated quote after character
2000; no paid/live calls or DB writes occur.

## Verification output

- Focused regression after cleanup: `2 passed, 1 warning in 1.40s` (pytest
  cache warning: local `.pytest_cache` path access denied).
- Final agent full suite after cleanup: `357 passed, 1 warning in 44.70s`;
  exit 0.
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 113 passed, 113 total`;
  exit 0.
- `git diff --check`: exit 0; Git emitted existing LF/CRLF conversion warnings.
- Web was not touched; typecheck/build were not rerun.

## Next / limitations

Slice 12 and Slice 13 are now implemented and logged below. Test fixtures use
synthetic in-memory records only; these are not gold labels or persisted data.
Real source yield and live Gemini quota remain unverified.
