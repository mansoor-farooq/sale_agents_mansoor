# Operational probe 20 — OSM free-source connectivity

Status: `PENDING_REVIEW`

## What was done

- Ran one bounded, read-only Layer J probe for `Karachi, Pakistan`, industry
  `food`, limit `2`, using the current Overpass failover implementation.
- No database write, paid provider, Gemini call, or key access occurred.

## Result

The probe stopped at the free Nominatim geocoding step with a visible
`ConnectError: All connection attempts failed`. No company rows were emitted.
The run provenance recorded `LAYER_J_OSM`, status `ERROR`, source URL
`https://nominatim.openstreetmap.org/search`, parser version `osm-overpass-v2`,
and the error. This is an infrastructure/network limitation in the current
environment, not evidence that Karachi OSM coverage is empty.

## Next

- Retry only when outbound access is available; keep failures visible.
- The 150-company Karachi FMCG human gold set and frozen campaign result rows
  remain required for measured benchmark KPIs.
