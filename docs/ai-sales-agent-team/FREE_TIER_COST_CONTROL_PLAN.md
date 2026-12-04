# Free-Tier Cost-Control Plan

## Goal

Validate lead quality and workflow value while keeping provider spend predictable. The free-tier phase is a measurement phase, not an attempt to run unlimited discovery.

## Operating limits

- Run a maximum of 10–25 companies in a pilot campaign.
- Require an explicit company service and location before dispatch.
- Run one discovery mode by default; add more modes only when the first pass is insufficient.
- Enrich contacts only after a company passes relevance scoring.
- Verify only the top-ranked contacts first; do not verify every discovered row.
- Cache search, company, and verification responses with a visible expiry time.
- Keep a daily and monthly provider-credit budget per company and per provider.
- Stop a campaign when the budget, duplicate rate, or low-quality threshold is reached.

## Provider waterfall order

1. Cached/internal evidence.
2. Low-cost public search and company pages.
3. Pakistan-specific registries and local sources when applicable.
4. Paid B2B enrichment only for shortlisted companies.
5. Email/phone verification only for contacts selected for outreach.

## Pilot gates

1. **Gate A — discovery:** at least 60% of sampled companies are relevant.
2. **Gate B — evidence:** every accepted lead has a source URL or explicit provider evidence.
3. **Gate C — contact:** verify a small sample before scaling the run.
4. **Gate D — workflow:** assign, review, and move accepted leads through the pipeline.
5. **Gate E — economics:** record cost per qualified lead before enabling a larger limit.

## Spend dashboard requirements

Track provider, request type, cache hit, credits consumed, successful fields, failed fields, and cost estimate. Show these metrics to internal administrators only; customer users should see lead quality and workflow status, not provider secrets or platform billing controls.

## Scale-up rule

Increase the campaign cap only when two consecutive pilot runs pass the quality and cost gates. If a provider is unavailable or a free-tier limit is reached, mark the field as unverified and continue with the next allowed source; never fabricate a verified result.
