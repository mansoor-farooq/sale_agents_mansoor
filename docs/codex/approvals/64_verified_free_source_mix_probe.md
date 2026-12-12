# Slice 64 — Read-only verified free-source mix probe

Date: 2026-12-12 (Asia/Karachi)
Status: PENDING_REVIEW — operational evidence captured; no campaign or DB write.

## Probe scope

One bounded elevated-network read-only probe used the verified-only waterfall for
Pakistan/Karachi/FMCG with limit 10 and only `LAYER_J_OSM` and
`LAYER_L_WIKIDATA` selected. Free sources only; no paid providers or Gemini.

## Observed result

Wikidata returned five explicit P856 websites:

- Eatara — `https://www.eatara.pk` — industry label `online food ordering`
- Cherish Foods — `https://www.cherishfoods.pk` — `food manufacturing`
- Unilever Pakistan — `http://www.unilever.pk/` — `fast-moving consumer goods`
- Millac Foods — `https://millacfoods.com/` — `food industry`
- SadaPure — `https://sadapure.com` — `food industry`

No domain was guessed; each source URL is the corresponding Wikidata entity.
These remain candidates pending first-party official-domain review and company
fit. Eatara is explicitly not treated as an FMCG approval because its observed
Wikidata industry label is online food ordering.

OSM returned no rows. Its three configured endpoints produced visible
`ReadTimeout`/`JSONDecodeError` failures and the final connector error; the run
did not convert those errors into an empty success.

## Ledger and safety

```text
osm:      answered=0, failed=4, lastFailure=ERROR
wikidata: answered=1, failed=0
paid provider calls: 0
Gemini calls: 0
```

No campaign was created or rerun, no DB rows were changed, and no seed/gold
labels, credentials, or existing tests were touched. Full output is preserved in
`apps/agent/bench/review/2026-12-12_verified_free_source_mix_probe.json`.

The diagnostic run used a non-persistent placeholder org identifier, so local
source-event callbacks logged invalid-UUID read failures without writing any
database row. Future probes will omit that callback identifier.

## Next evidence step

Run the existing official-domain resolver and first-party crawler read-only on
these five explicit websites. Keep candidates in Review Queue evidence until
verbatim company-fit and contact provenance are available.
