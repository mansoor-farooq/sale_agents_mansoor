# Slice 65 — Read-only official-domain crawl and company-fit evidence

Date: 2026-12-12 (Asia/Karachi)
Status: PENDING_REVIEW — evidence captured; no domain approval or DB write.

## Resolver evidence

Four of five explicit Wikidata websites scored `PASS` at the resolver threshold
(Eatara, Cherish Foods, Millac Foods, SadaPure). Unilever Pakistan remained
`UNKNOWN` because robots.txt disallowed the fetch. No domain was guessed or
auto-approved.

## First-party crawl and fit

Bounded crawls read only official hosts. The confirmed Karachi FMCG v3 gate
returned `0 PASS`, `1 NEEDS_EVIDENCE` (Millac Foods), and `3 REJECTED` (Eatara,
Cherish Foods, SadaPure). Therefore the production gate correctly allowed zero
of these companies into post-gate contacts/A5/A7.

The crawl nevertheless observed source-backed contacts: Eatara
`support@eatara.pk` and `+923321993333`; Cherish Foods
`info@cherishfoods.pk` and phone values in local/international formats; Millac
Foods `consumercare@millacfoods.com` and `111645522`; SadaPure
`contact@sadapure.com` and `+923084672336`. Millac also exposed a same-DOM-block
decision-maker record: `Sajjad Hussain`, `General Manager Bulk Sales`, with a
verbatim about-page excerpt. These are diagnostic evidence only and were not
persisted as leads.

## Verification and safety

Full structured output is in
`apps/agent/bench/review/2026-12-12_verified_domain_crawl_fit.json`.

```text
paid provider calls: 0
Gemini calls: 0
DB writes: 0
robots blocked: Unilever Pakistan
```

No migrations, seeds, credentials, or existing tests were touched. The observed
Cherish local/international phone variants identify a canonical phone-key
deduplication improvement for the next bounded code slice.

The diagnostic process used a non-persistent placeholder org identifier. The
agent source-event callback consequently emitted invalid-UUID errors in the
local API log; this was a read-only callback failure and did not write any
database row. Future operational probes will omit the callback org identifier.
