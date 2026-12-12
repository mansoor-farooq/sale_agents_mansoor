# Karachi FMCG human-review handoff

File to review: `2026-12-12_karachi_review_cohort.csv`

## Fill only the four label columns

- `official_domain_confirmed`: write `YES` only when the candidate website is
  the company’s first-party site **and** a separate credible cross-reference
  supports the match. Write `NO` when evidence clearly disproves the match.
  Leave blank when evidence is insufficient or ambiguous.
- `label_source`: record the exact evidence URLs, separated by `;`. Include
  the first-party company page and the cross-reference used for approval.
- `labeler`: reviewer name or stable reviewer ID.
- `review_reason`: short evidence-backed explanation. Do not copy the search
  filter into this field as a company fact.

Do not edit `company_name`, `source`, `source_url`, `domain`, `city`,
`industry`, provenance dates, or parser metadata. Those values are source
observations, not human labels. Do not infer Karachi, FMCG fit, or official
domain from a query filter alone.

## After review

Keep the labeled CSV at an explicit path outside `bench/seeds.csv` and
`bench/gold.csv`. The benchmark runner accepts it directly as `--gold` and
maps `domain` to `expected_domain` only for an explicit `YES` label:

```powershell
cd E:\sale_agents\apps\agent
.venv\Scripts\python.exe -m bench.run_bench `
  --variant day7_reviewed `
  --seeds bench/seeds.csv `
  --gold bench/review/2026-12-12_karachi_review_cohort_reviewed.csv `
  --results bench/review/frozen_campaign_results.json
```

`frozen_campaign_results.json` must contain observed campaign rows and their
source-backed contacts/claims; it must not contain invented results. Until
both the labels and frozen results are supplied, the report must remain
`UNVERIFIED`.
