# 14 — Domain Review Queue state and free-source live pilot

**Status:** PENDING_REVIEW — implementation and controlled live evidence
recorded on 2026-12-12; independent audit not run.

## What was found and changed

The controlled free-source pilot showed that A2 created `domain_review_queue`
inside its stage metadata but did not return the list at the graph-state top
level. That could hide unconfirmed official domains from downstream Review
Queue consumers.

- `apps/agent/agents/a2_identity.py:219-228`: returns the complete
  `domain_review_queue` alongside `deduplicated_companies` and `stage_results`.
- `apps/agent/orchestrator/state.py:24-30`: declares the queue as a LangGraph
  state channel so the top-level return is retained through the graph.
- `apps/agent/tests/test_domain_review_queue_state.py:1-58`: new offline test
  mocks the resolver and proves `UNKNOWN` plus `PENDING_REVIEW`, structured
  candidate score/reason/source URL, and cleared website/domain fields.
- Scope and safety boundary are recorded at `docs/codex/TASK.md` Slice 4.

## Controlled live free-source evidence

No paid provider, Gemini, database, migration, seed, or key was used. The
pilot used only public Wikidata and OpenStreetMap endpoints with memory cache,
tenant run context, and a limit of 3.

- Wikidata returned three public candidates: Pakistan Petroleum
  (`ppl.com.pk`, `https://www.wikidata.org/entity/Q732663`), National Bank of
  Pakistan (`nbp.com.pk`, `https://www.wikidata.org/entity/Q2883425`), and Heavy
  Industries Taxila (`hit.gov.pk`, `https://www.wikidata.org/entity/Q3129142`).
- OSM Overpass produced a visible `ReadTimeout` in the second bounded live
  attempt. Its
  provenance recorded `LAYER_J_OSM`, source URL
  `https://overpass-api.de/api/interpreter`, status `ERROR`, and parser
  version `osm-overpass-v2`; the failure was not converted to an empty result.
- A2/A3 first-party checks kept all three Wikidata candidates at
  `NEEDS_EVIDENCE`; E1, E3, E4, and E4B were `UNKNOWN` because current
  operation, Karachi, industry, and business-type evidence was absent. No
  contact extraction was allowed.
- The live run ledger showed Wikidata `OK` and OSM `ERROR`; no paid-provider
  entries and no Gemini calls were present.
- After the Slice 4 fix, a second read-only live A2 check returned
  `candidate_count: 3`, `queue_count: 3`, all queue statuses `UNKNOWN`, all
  approval statuses `PENDING_REVIEW`, and `cleared_domains: 3`. This confirms
  unconfirmed real candidates remain review-only at the graph boundary.

## Verification output

- Focused test after state-channel wiring: `1 passed, 1 warning in 1.32s`.
- Agent full suite after state-channel wiring: `358 passed, 1 warning in
  45.43s`; exit 0.
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 113 passed, 113
  total`; exit 0.
- `git diff --check`: exit 0; Git emitted existing LF/CRLF conversion warnings.

## Limitations / next input

The pilot is a small live observation, not a quality benchmark. Wikidata's
candidate query is broad and the confirmed FMCG gate correctly abstained on
these records. A larger source cohort and the human-labeled 150-company
Karachi FMCG gold set are still required for precision, recall, contact yield,
and the 2pp release gate.
