# Operational probe 22 — Wikidata real candidates with network access

Status: `PENDING_REVIEW`

## What was done

- Re-ran one bounded, read-only Wikidata SPARQL query for Pakistan with limit
  `5` using elevated network access.
- No database write, paid provider, Gemini call, or key access occurred.

## Real result

Five source-backed candidates were returned:

- CA Sports — `https://www.ca-sports.com.pk/` — Wikidata Q5008949
- Adamjee Group — `http://adamjees.net/` — Wikidata Q4680153
- Allied Bank Limited — `https://www.abl.com` — Wikidata Q4732553
- Pakistan Petroleum — `http://www.ppl.com.pk/` — Wikidata Q732663
- Pakistan Aeronautical Complex — `http://www.pac.org.pk` — Wikidata Q4119630

Every row carried `primary_source=LAYER_L_WIKIDATA`, a normalized HTTPS
Wikidata entity URL, CC0 license attribution, parser version, and distinct
`retrieved_at` / `source_record_date` values. Industry remained empty where
Wikidata did not provide it; no value was inferred.

## OSM comparison

The elevated Karachi OSM probe still failed visibly: `overpass-api.de` timed
out, then `overpass.private.coffee` returned non-JSON. No OSM rows were emitted
and the two endpoint errors were preserved in source errors/provenance.

## Next

- Resolve only these explicit Wikidata websites through the official-domain
  resolver and crawl policy.
- Keep the 150-company human gold set requirement unchanged.
