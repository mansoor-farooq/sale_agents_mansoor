# 17 — Live free-source probe (Wikidata + OSM)

**Status:** PENDING_REVIEW — bounded operational probe completed on 2026-12-12;
no production code, database, seed, or benchmark label was changed.

## Probe contract

- Wikidata query: `country=Pakistan`, `limit=5`, Layer L only.
- OSM query: `country=Pakistan`, `city=Karachi`, `industry=FMCG`, `limit=5`,
  sales-only filtering, Layer J only.
- Both requests used the existing free-source clients, in-memory cache, and
  in-memory rate limiter. No paid provider, Gemini, database write, or key
  output was permitted.

## Observed Wikidata result

The public SPARQL endpoint returned five real candidates. Each row had a
first-party website, a Wikidata entity source URL, and a provenance record with
CC0 attribution and distinct retrieval/source-record timestamps:

| Company | Domain | Entity source |
|---|---|---|
| Adamjee Group | `adamjees.net` | `https://www.wikidata.org/entity/Q4680153` |
| Askari Bank | `akbl.com.pk` | `https://www.wikidata.org/entity/Q4807137` |
| Allied Bank Limited | `abl.com` | `https://www.wikidata.org/entity/Q4732553` |
| Pakistan Petroleum | `ppl.com.pk` | `https://www.wikidata.org/entity/Q732663` |
| Pakistan Aeronautical Complex | `pac.org.pk` | `https://www.wikidata.org/entity/Q4119630` |

The client recorded `primary_source=LAYER_L_WIKIDATA`, parser version
`wikidata-sparql-v1`, and license note `Wikidata structured data is available
under CC0 1.0 Universal.` No contact or company-fit claim was promoted by this
probe; these are source candidates only.

## Observed OSM result

The Overpass request failed with `httpx.ReadTimeout` while fetching the public
endpoint. The existing source path surfaced the exception and recorded an error
provenance/ledger event; it did not convert the failure to a false empty result.
This is a source-availability limitation, not evidence that Karachi has zero
OSM candidates.

## Verification and limitations

- Command exited 0 for Wikidata and printed five source-backed rows.
- OSM command exited non-zero with the visible `httpx.ReadTimeout` above.
- The Redis rate-limiter connection was unavailable, so the existing bounded
  in-memory limiter was used; this was visible as a debug message.
- No leads were created, no domain was approved, and no benchmark gold labels
  were fabricated. Official-domain confirmation and company-fit/contact
  extraction still require the normal A2/A3 gates and reviewer evidence.
