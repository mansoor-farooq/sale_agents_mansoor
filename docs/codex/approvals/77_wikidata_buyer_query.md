# Slice 77 — Wikidata organization/company buyer recall

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/sources/layer_l_wikidata.py` keeps the legacy Pakistan
  `business enterprise` type and adds explicit Wikidata `company` and
  `organization` types through a bounded UNION. This admits real entities such
  as Shan Food Industries without using an expensive transitive property path.
- Owner-confirmed FMCG industry queries now reject explicit service labels such
  as `food delivery`, `online food ordering`, `restaurant`, `retail`, and
  `supermarket`. These are discovery filters only; they never become company
  facts.
- Added two offline query regressions in
  `apps/agent/tests/test_wikidata_buyer_query.py`; existing tests were not
  edited.

## Verification

- Focused Wikidata tests: `6 passed, 1 warning`.
- Full agent: `439 passed, 1 warning in 46.36s`.
- API: `20 suites passed, 119 tests passed`.
- Web typecheck: exit `0`.
- Web build: compiled successfully, `25/25` static pages; existing hook lint
  warnings only.
- `git diff --check`: exit `0` with only normal LF/CRLF working-copy warnings.

## Live free-source probe

- Direct Wikidata SPARQL query returned HTTP `200` in about 6.9 seconds.
- Unique candidates included `Shan Food Industries`, `Millac Foods`,
  `Cherish Foods`, `SadaPure`, and `Unilever Pakistan`.
- `Eatara` (`food delivery` / `online food ordering`) was excluded by the
  query filter.
- No database write, paid provider call, or Gemini call was made.

## Bounded same-campaign verification

- The existing owner-approved campaign
  `8dc6ff49-a537-40a8-85bc-2f2b09ba3b1e` was re-dispatched; no new campaign
  row, migration, seed, or protected-row change was performed.
- Final campaign counts: `discovered=5`, `researched=5`, `qualified=1`,
  `failed=2`, `status=COMPLETED`.
- `Shan Food Industries` is the qualified row: official domain
  `shanfoods.com`, Karachi claim, spice/food industry claims, production /
  packaging / distribution claims, 25 grounded claims, and source-backed
  phone `+922135053076`. No email or named decision-maker was found.
- Cherish Foods, Eatara, and SadaPure stayed rejected on observed city or
  evidence rules; Unilever stayed review-only because robots/domain evidence
  was unavailable. Unknown values remained empty.
- Provider ledger remained free-only: paid calls `0`, Gemini calls `0`;
  Gemini validator stayed visibly blocked by cap/RPM policy.

## Limitations

- This slice improves discovery recall/precision only. Official-domain review,
  first-party company-fit evidence, and post-gate contacts still decide lead
  acceptance. One qualified company was reached, but the run did not produce a
  named decision-maker or email. No company/person/contact was fabricated.
