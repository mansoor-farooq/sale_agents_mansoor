# 44 — Explicit FMCG company statements and v2 rerun

**Status:** PENDING_REVIEW — deterministic extraction and measured rerun complete.

## Inspection evidence

Saved inspection artifact: `apps/agent/bench/review/2026-12-12_fmcg_v2_page_inspection.json`.
All requests used the existing robots-respecting scraper and returned:

| Site | HTTP/outcome | Text length | Finding |
|---|---|---:|---|
| Fusion Beverages | 200 / OK | 4,740 | Real visible beverage/food statements; no paid source used. |
| National Foods | 200 / OK | 168 | Parked-link page (`nationalfoods.com ... Find information...`), no usable corporate facts. |
| Shan Foods | 200 / OK | 5,947 | About page explicitly mentions spice industry, production, packaging, and distribution. |
| Tapal Tea | 200 / OK | 3,295 | About page explicitly mentions tea, exports, Karachi HQ, and Lahore regional/factory locations. |

No WAF/robots bypass was attempted. All four were HTTP `200`; National's
response was still unusable because it contained only parked-domain text.

## Code change

`apps/agent/tools/page_facts.py` now accepts only attributed, verbatim
company statements for the owner-confirmed FMCG terms. It supports company
names already present in JSON-LD/meta/title evidence, direct first-party
`we/our` statements, and direct manufacturer/distributor/exporter predicates.
Relation, future, negated, product-heading, customer, partner, and hiring
sentences remain rejected. Values are never lemmatized: `exports` is not
silently changed to `export`, and every accepted proposal keeps its exact
quoted passage.

New offline regressions are in
`apps/agent/tests/test_explicit_fmcg_statements.py` (5 tests). A runner timing
bug was also corrected in `apps/agent/bench/review/run_icp_v2.py`: eligibility
now evaluates after crawl retrieval timestamps, so fresh claims are not
incorrectly treated as future evidence.

## After-rerun fit gate

Artifact: `apps/agent/bench/review/2026-12-12_fmcg_v2_campaign_results.json`.

| Company | E1 | E3 | E4 | E4B | E6 | Fit | Post-gate contacts |
|---|---|---|---|---|---|---|---:|
| Fusion Beverages | UNKNOWN | UNKNOWN | FAIL (observed `beverage` is not the exact policy value `beverages`) | UNKNOWN | UNKNOWN | REJECTED | 0 |
| National Foods | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | NEEDS_EVIDENCE | 0 |
| Shan Foods | PASS | UNKNOWN | PASS | UNKNOWN | PASS | NEEDS_EVIDENCE | 0 |
| Tapal Tea | PASS | PASS | PASS | UNKNOWN | PASS | NEEDS_EVIDENCE | 0 |

The extractor improvement made Shan and Tapal's explicit industry/operation
evidence usable, and Tapal's Karachi/Lahore evidence still passes E3. No site
reached `PASS` because the confirmed business-type rule (E4B), and for some
sites other company-fit evidence, remains absent. Therefore contact extraction
was correctly not invoked for any company. No contacts were fabricated.

The earlier pre-fix run had incorrectly marked fresh claims as future because
the harness captured `now` before crawling. Its all-UNKNOWN rule summary is
not used as a performance baseline. The authoritative after-run above uses a
post-fetch decision timestamp; no claim status was manually changed.

Final run metrics: `112.795s` batch time, paid-provider calls `0`, Gemini calls
`0`, provider ledger empty, and `14` source-error outcomes (`NOT_FOUND`,
`TIME_BUDGET`, `UNSUPPORTED_CONTENT`, and `LOGIN_REQUIRED`) recorded from
crawl summaries. HTTP 429, robots-denied, and blocked counts were `0`. These
failures remained visible in `crawl_not_read`; they did not become fake empty
contact results.

## Benchmark

`bench.run_bench --variant real_free_fmcg_pilot_v2` regenerated:

- Seed rows: `0`; human-labeled review rows: `150` (still blank/pending).
- Discovery recall: `0.0%` from frozen inputs, not a real-campaign recall claim.
- Official-domain precision: `UNVERIFIED`; abstention rate: `100.0%`.
- Source-backed contact yield: `0.0%`; unsourced-contact rate: `UNVERIFIED`.
- Batch time: `112.795s`; source errors `14`; HTTP 429 `0`; robots denied `0`;
  blocked `0`; paid calls `0`; Gemini `0/0` cap.
- Two-percentage-point release gate: `UNVERIFIED` because human labels and a
  comparable frozen result baseline are missing.

## Verification

- Focused extractor regressions: `18 passed, 1 warning in 1.07s`.
- Full agent suite: `400 passed, 1 warning in 45.91s` (exit code 0).
- API Jest: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116 total`
  (exit code 0).
- `git diff --check`: exit code 0; only existing LF/CRLF conversion warnings.

## Remaining limitations

- No company passed the contact-independent gate, so this rerun produced no
  post-gate contacts to compare.
- National Foods needs a real official page response; the parked response was
  not bypassed or treated as evidence.
- Official domains remain `UNKNOWN` until the 150-row human review packet is
  labeled. No seed/gold files were edited.
