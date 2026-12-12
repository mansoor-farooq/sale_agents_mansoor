# Slice 50 — Wikidata FMCG candidate domain-review evidence

Status: PENDING_REVIEW (operational evidence recorded)

## What was done

- Ran the existing official-domain resolver against the five explicit Wikidata websites from Slice 49.
- Saved structured scores/signals in `apps/agent/bench/review/2026-12-12_wikidata_fmcg_domain_review.json`.
- No resolver result was persisted as a human approval: every row has `review_required=true`, `approval_status=REVIEW_REQUIRED`, and `official_domain=null`.

## Results

- Eatara: resolver `PASS`, score 65; first-party title/OG/JSON-LD and redirect-stability signals.
- Cherish Foods: resolver `PASS`, score 65; first-party title/OG/JSON-LD and redirect-stability signals.
- Unilever Pakistan: `UNKNOWN`; robots policy returned `ROBOTS_DISALLOWED`.
- Millac Foods: resolver `PASS`, score 65; title and redirect stability plus Wikidata P856 identity signal.
- SadaPure: resolver `PASS`, score 65; first-party title/OG/JSON-LD and redirect-stability signals.

All candidates remain Review Queue items, not sales leads. Paid calls `0`; Gemini calls `0`; no database writes.

## Verification

- `git diff --check`: exit code `0`; only existing LF/CRLF normalization warnings.
- No code or tests changed in this operational slice; the previous Slice 49 full suites remain the authoritative code verification (`410` agent tests, `116` API tests).

## Limits

Human reviewer must approve each domain using company-site plus cross-reference evidence before the company enters the sales list. The 150-company benchmark gold labels remain missing.
