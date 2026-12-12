# Slice 80 — Bounded official-domain transient retry

Status: `PENDING_REVIEW`

## What was done

- `apps/agent/tools/domain_resolver.py` now retries one source-provided
  official-domain fetch only for `NETWORK_ERROR`, `HTTP_ERROR`, or
  `RATE_LIMITED` outcomes. The existing website rate limiter is acquired for
  each attempt, and any `Retry-After` value is bounded to two seconds.
- Robots, policy, CAPTCHA, login, unsupported-content, circuit-open, and other
  hard outcomes are not retried; the final resolver result remains `UNKNOWN`
  with its visible page-fetch reason.
- Added two offline regressions in
  `apps/agent/tests/test_domain_resolver_retry.py`: transient recovery and
  hard-block no-retry. No existing test was edited.
- No paid provider, Gemini, schema, DB, source-config, user, key, dependency,
  seed, or migration change was made.

## Verification

- Focused resolver tests: `9 passed, 1 warning`.
- Full agent: `445 passed, 1 warning in 46.45s`.
- API: `20 suites passed, 119 tests passed`.
- Web typecheck: exit `0`.
- Web build (elevated worker execution): compiled successfully and generated
  `25/25` static pages; existing React hook lint warnings only.
- `git diff --check`: exit `0` with normal LF/CRLF working-copy warnings.

## Live evidence

- A standalone free `scrape_url` probe against Shan root and `/about/` returned
  HTTP `200`, readable text, and official-host final URLs. This confirms the
  transport can read the source when the transient request succeeds.
- No paid provider or Gemini calls were made. The prior campaign rerun's
  transient failure remains visible in its run evidence; no fabricated retry
  success was recorded.

## Limitations / next work

- A subsequent bounded campaign rerun is still needed to observe whether the
  one-retry resolver recovers Shan into a persisted qualified lead and named
  DecisionMaker under live network conditions.
- The 150-company human-labelled Karachi FMCG gold set remains required for
  measured benchmark precision/recall and release-gate claims.
