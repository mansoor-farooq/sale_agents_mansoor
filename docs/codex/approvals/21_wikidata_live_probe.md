# Operational probe 21 — Wikidata free-source connectivity

Status: `PENDING_REVIEW`

## What was done

- Ran one bounded, read-only Wikidata SPARQL probe for Pakistan with limit `5`.
- Used the existing CC0 provenance path and in-memory cache only.
- No database write, paid provider, Gemini call, or key access occurred.

## Result

The request failed with `ConnectError: All connection attempts failed` at
`https://query.wikidata.org/sparql`. No candidate rows were emitted. The run
recorded `LAYER_L_WIKIDATA`, status `ERROR`, retrieval timestamp, CC0 license
note, parser version, and the error in `_source_provenance`. This is a network
availability result, not evidence that Wikidata has no Pakistan candidates.

## Next

- Retry when outbound access is available; keep errors visible and do not turn
  them into empty success results.
- Human gold rows remain required for benchmark completion.
