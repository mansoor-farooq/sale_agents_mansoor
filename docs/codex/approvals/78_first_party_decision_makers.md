# Slice 78 — First-party inline decision-maker evidence

Status: `PENDING_REVIEW`

## What was done

- Added an inline, same-DOM-block extractor in
  `apps/agent/tools/page_facts.py` for explicit honorific + name + title
  statements such as `Mr. Sikander Sultan, Chairman, Shan Foods`. The
  extracted person keeps the fetched page URL, observed timestamp, and a
  verbatim excerpt; no cross-block pairing or inferred owner is added.
- Included paragraph blocks in the existing evidence-first contact scan while
  preserving hidden-tag removal, relation/disconfirmer rejection, and the
  existing heading/card path.
- Added three new offline regressions in
  `apps/agent/tests/test_first_party_decision_makers.py`: valid inline Shan
  evidence, separate-block non-pairing, and a customer-of relation rejection.
- No API, schema, DB, user, source-config, key, dependency, or existing test
  was changed.

## Verification

- Focused slice tests: `3 passed, 1 warning`.
- Existing contact regressions: `10 passed, 1 warning`.
- Full agent: `442 passed, 1 warning in 46.37s`.
- API: `20 suites passed, 119 tests passed`.
- Web typecheck: exit `0`.
- Web build (elevated worker execution): compiled successfully and generated
  `25/25` static pages; existing React hook lint warnings only.
- `git diff --check`: exit `0` with normal LF/CRLF working-copy warnings.

## Live evidence check

- Fetched `https://www.shanfoods.com/about/` directly with the free HTTP
  client: HTTP `200`, final URL unchanged, 89,661 HTML bytes.
- The extractor returned exactly one named person: `Sikander Sultan` —
  `Chairman`, with the exact first-party paragraph as its excerpt and the
  official Shan URL as source.
- The existing A5 in-memory path consumed that source-backed contact and
  emitted a `PROBABLE_MATCH` DecisionMaker with source type `LAYER_G_WEBSITE`.
- No paid provider or Gemini call was made. The API was not running during this
  turn, so no same-campaign DB rerun/persistence check was claimed.

## Limitations / next work

- The previous campaign's historical rows were not rewritten or cleaned. A
  future bounded rerun with the API online can verify DB persistence of this
  newly extracted DecisionMaker; no protected rows should be modified.
- The 150-company human-labelled Karachi FMCG gold set is still required for
  benchmark precision/recall and release-gate measurements.
