# Operational probe 23 — Wikidata candidate through domain resolver and crawl

Status: `PENDING_REVIEW`

## Real end-to-end evidence

- Source candidate: CA Sports, supplied by Wikidata entity Q5008949.
- Explicit website: `https://www.ca-sports.com.pk/` (no slug guessing).
- Official-domain resolver result: `PASS`, score `65`.
- Explainable signals: page title matched `CA Sports`, redirect host stayed on
  `ca-sports.com.pk`, and the Wikidata P856 first-party identity signal matched.
- Bounded official-site crawl read the homepage successfully. Explicit
  `/contact`, `/about`, and `/team` paths returned `NOT_FOUND`; no public email,
  phone, or named person was extracted.
- Contacts exported: `0`. Unknown stayed empty; no contact was fabricated.
- Paid API calls: `0`; Gemini calls: `0`; database writes: `0`.

## Limitation

This is one real candidate, not the 150-company benchmark. Domain approval still
requires the existing reviewer workflow when independent cross-reference evidence
is needed, and the human gold set remains outstanding.
