# Slice 70 — Owner-confirmed FMCG Wikidata term expansion

Status: `PENDING_REVIEW`

## What was done

- Added `_OWNER_CONFIRMED_FMCG_TERMS` and exact-shorthand expansion in
  `apps/agent/sources/layer_l_wikidata.py:22-65`. Only `industry="FMCG"` is
  expanded to the owner-confirmed terms; other industries and empty/optional
  behavior remain unchanged.
- Added offline tests in
  `apps/agent/tests/test_wikidata_fmcg_term_expansion.py:1-51` proving the exact
  vocabulary and query rendering. No existing test was edited.
- The expansion affects SPARQL filtering only. Returned Wikidata labels remain
  discovery evidence and still require official-domain review and first-party
  company-fit evidence.

## Verification

- Focused test: `2 passed, 1 warning in 0.97s`.
- Agent suite: `429 passed, 1 warning in 45.93s`.
- API suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116 total`.
- `git diff --check`: exit code `0` (only existing LF/CRLF warnings).

## Read-only live Wikidata probe

Input: Pakistan, `industry="FMCG"`, limit 10. Output: `5` explicit P856
candidate websites, with no source errors and no paid/Gemini calls:

- Eatara — `eatara.pk` — Wikidata industry `food delivery`
- Cherish Foods — `cherishfoods.pk` — `food manufacturing`
- SadaPure — `sadapure.com` — `food industry`
- Unilever Pakistan — `unilever.pk` — `fast-moving consumer goods`
- Millac Foods — `millacfoods.com` — `food industry`

This was a read-only source probe with no organization context, no campaign
creation, and no DB writes. These rows remain unapproved until resolver,
first-party crawl, and human domain review are completed.

The combined read-only verified-only waterfall was also run with both OSM and
Wikidata enabled. OSM produced three visible endpoint errors; Wikidata returned
four rows in the final ranked result (`Eatara`, `Cherish Foods`, `Unilever
Pakistan`, and `Millac Foods`). The ledger showed `wikidata` answered and no
paid/Gemini providers. This proves OSM cannot starve the Wikidata path after
the waterfall fix; it does not approve domains or persist leads.

## What is next

- Owner approval is still required before running a second production campaign;
  the first bounded campaign already consumed the approved run and failed
  acceptance.
- The 150-company Karachi FMCG human gold set remains required for measured
  precision/recall and the 2pp release gate.

## UI audit limitation

The internal browser runtime was retried for a read-only authenticated audit,
but initialization failed before a tab was created (`failed to write kernel
assets`, OS error 3). No login request, campaign mutation, or credential output
occurred in that attempt. Local health endpoints remain independently verified
at HTTP 200.
