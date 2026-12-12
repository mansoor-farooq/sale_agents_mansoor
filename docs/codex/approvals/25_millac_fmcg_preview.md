# Operational probe 25 — Millac Foods FMCG preview

Status: `PENDING_REVIEW`

## Real end-to-end evidence

- Wikidata candidate: Millac Foods, entity Q116186298.
- Observed Wikidata industry: `food industry`.
- Explicit website: `https://millacfoods.com/`.
- Official-domain resolver: `PASS`, score `65`; title match, stable redirect,
  and Wikidata first-party identity were observed.
- Internal Website Preview returned `PARTIAL` because several product/contact
  paths required login and the crawl page budget was reached.
- Source-backed public contacts returned by the preview:
  - phone `111645522`, source `https://millacfoods.com/`
  - email `consumercare@millacfoods.com`, source `https://millacfoods.com/`
- Both contacts retained verbatim `tel:` / `mailto:` HTML excerpts,
  `observed_at`, and four deduplicated source URLs.
- A separate official `/about-us/` page exposed the named public decision-maker
  `Sajjad Hussain`, with the page excerpt stating `General Manager Bulk Sales`.
  The system did not pair that person with the company email or phone.
- Paid API calls: `0`; Gemini calls: `0`; database writes: `0`.

## Limitations

- This is one real FMCG candidate, not the 150-company benchmark.
- Wikidata industry evidence is broad (`food industry`); campaign ICP rules
  still decide whether the company qualifies for the configured services.
- The preview crawl remained partial and did not bypass login-required pages.
