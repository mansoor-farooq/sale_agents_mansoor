# Slice 51 — Wikidata FMCG candidate first-party enrichment

Status: `PENDING_REVIEW` (continuous mode)

## What was done

- Used only the five explicit Wikidata P856 websites from the approved
  candidate artifact. No slug guessing, directory discovery, DB writes, paid
  providers, or Gemini calls were used.
- Ran the existing first-party website crawler with `allow_llm=false` and the
  owner-confirmed Karachi FMCG v3 policy.
- Saved the source-backed results in
  `apps/agent/bench/review/2026-12-12_wikidata_fmcg_candidate_enrichment.json`.
- No domain was auto-approved. No post-gate contact extraction, A5 decision
  maker pass, or A7 MX pass ran because no candidate reached company-fit
  `PASS`.

## Results

| Candidate | Fit | Main evidence / blocker | Post-gate contacts |
|---|---|---|---:|
| Eatara | `REJECTED` | First-party address says Islamabad; E3 is outside Karachi ICP | 0 |
| Cherish Foods | `REJECTED` | First-party manufacturer/food claims are present, but operating city is Lahore; E3 fails | 0 |
| Unilever Pakistan | `NEEDS_EVIDENCE` | Crawl stopped at visible `ROBOTS_DISALLOWED`; no first-party facts fetched | 0 |
| Millac Foods | `NEEDS_EVIDENCE` | Karachi head-office evidence is verified, but E1/E4/E6 remain unknown; several pages are `LOGIN_REQUIRED` | 0 |
| SadaPure | `NEEDS_EVIDENCE` | Lahore appears inside an address claim, but city/industry/operation evidence is not mapped sufficiently | 0 |

Summary: `0 PASS`, `3 NEEDS_EVIDENCE`, `2 REJECTED`, `0` post-gate contacts.
All observed claims keep their exact source URL and verbatim excerpt in the
artifact. Unknown and blocked states remain visible.

## Verification

- Agent: `410 passed, 1 warning in 55.11s` (`pytest -q`)
- API: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116 total`
  (`npx jest --runInBand`)
- `git diff --check`: exit code `0` (Git emitted only existing LF/CRLF working-
  tree warnings)
- Artifact JSON syntax: `JSON_VALID`

## What is next

- Keep these domains in Review Queue until a reviewer has sufficient official
  site plus cross-reference evidence.
- A future bounded slice may improve address/industry/operation extraction, but
  must keep exact excerpts and fail closed on missing evidence.
- The 150-company Karachi FMCG human gold set and frozen result rows are still
  required for measured benchmark precision/recall and the 2pp release gate.

## Known limitations

- This was a read-only enrichment probe, not a production campaign or DB run.
- No candidate qualified for contacts, so contact yield and A5/A7 performance
  cannot be inferred from this slice.
- Unilever was not fetched because robots policy disallowed it; no bypass was
  attempted.
