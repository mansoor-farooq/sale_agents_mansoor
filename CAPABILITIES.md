# Verdict Capabilities Matrix

> Generated from `AUDIT.md` for Verdict → `sale_agents` Slice 1. Classifications
> apply to the current Verdict functions as written, under free-first,
> evidence-safe rules. DROP modules are listed separately and are not part of
> the integration matrix.

## Summary

The matrix contains 77 public capability rows from the non-DROP Verdict engine
and research modules. Private helpers are listed separately where they create a
provider or safety boundary.

- **53** capabilities are FREE and can be considered for a later adapter slice.
- **18** capabilities are RISKY and must be disabled by default behind an explicit flag.
- **6** capabilities are MIXED because one public function exposes both safe and risky paths.
- **1** operation is PAID (`send_resend()`), and it belongs to a DROP outbound module.
- **5** research modules are DROP because they generate or send outbound messaging.

FREE does not mean “no network.” It means no API key, no paid account, no Bing
scraping, and no active SMTP reputation/port risk under this matrix. All target
website, DNS, Gravatar and M365 calls still need provenance, rate limiting and
visible failures in `sale_agents`.

## FREE Capabilities

These functions are free to call in principle. A Slice 2 adapter must still
enforce the existing crawl policy, max-two-concurrent-request rule, cache and
rate-limiter seams, and `ProvenanceRecord` output.

| Function | Module | What it does | External calls | sale_agents integration notes |
|---|---|---|---|---|
| `load_addresses()` | `engine/backtest.py` | Extracts and de-duplicates emails from a local text/CSV/bounce file. | Local file read only. | Utility only; not a source adapter. |
| `report()` | `engine/backtest.py` | Prints local backtest counts and returns a summary. | None. | Reporting utility only. |
| `local_pattern()` | `engine/discovery.py` | Derives a local-part shape such as `f.w` or `w.w`. | None. | Pattern is a hypothesis, never an observed contact fact. |
| `candidates()` | `engine/discovery.py` | Generates candidate addresses from observed patterns and a person name. | None. | Return candidates only as unverified hypotheses; do not persist/export as contacts. |
| `check_spf()` | `engine/domain_audit.py` | Checks SPF records and policy quality. | DNS/TXT via `dnspython`. | Map DNS result and timestamp to `ProvenanceRecord`; preserve `dnsfail`. |
| `check_dmarc()` | `engine/domain_audit.py` | Checks DMARC policy and reporting address. | DNS/TXT via `dnspython`. | Evidence signal, not an email-validity result. |
| `check_dkim()` | `engine/domain_audit.py` | Tries the fixed selector list for DKIM records. | DNS/CNAME/TXT via `dnspython`. | Preserve `unknown` when resolver failures prevent checking. |
| `check_mx()` | `engine/domain_audit.py` | Reports MX availability and known gateway. | DNS through `resolve_mx()`. | Safe DNS signal; do not infer mailbox existence. |
| `check_mta_sts()` | `engine/domain_audit.py` | Checks `_mta-sts` TXT publication. | DNS/TXT via `dnspython`. | Store as domain posture evidence with source name, not as contact evidence. |
| `audit_domain()` | `engine/domain_audit.py` | Combines MX/SPF/DMARC/DKIM/MTA-STS into checks, score and grade. | DNS only. | Direct candidate for a `BaseSource.enrich()` signal; preserve partial/unknown checks. |
| `precheck()` | `engine/precheck.py` | Performs syntax, typo, disposable, MX, role, gateway, SPF and DMARC checks. | DNS MX/TXT; no SMTP. | Keep `PLAUSIBLE` as domain-level evidence, never `VERIFIED` mailbox status. |
| `submit()` | `engine/probe_queue.py` | Adds a local in-memory probe job. | Local memory/UUID/lock. | Not persistence; do not use instead of the sale_agents database. |
| `claim()` | `engine/probe_queue.py` | Claims pending in-memory jobs. | Local memory/time. | Only queue coordination; underlying probe remains risky. |
| `complete()` | `engine/probe_queue.py` | Marks an in-memory job complete. | Local memory. | Do not treat a supplied result as source-backed without validating its provenance. |
| `get()` | `engine/probe_queue.py` | Reads an in-memory job. | Local memory. | Not a durable job/status store. |
| `wait()` | `engine/probe_queue.py` | Polls an in-memory job until done or timeout. | Local memory/sleep. | Preserve timeout as visible incomplete state. |
| `stats()` | `engine/probe_queue.py` | Returns local queue counts and worker-token presence. | Local memory/environment. | Operational diagnostic only. |
| `authorised()` | `engine/probe_queue.py` | Compares a worker token with the configured token. | Local token comparison. | Never expose the token; keep internal authentication boundaries. |
| `gravatar()` | `engine/soft_signals.py` | Positive-only exact-address avatar signal. | HTTPS GET to `www.gravatar.com`; no key. | `real` is a positive signal only; `none` is not invalidity. Record URL/time/status. |
| `is_microsoft365()` | `engine/soft_signals.py` | Detects an M365 MX hostname. | None. | Local classifier only; it does not verify a mailbox. |
| `microsoft365()` | `engine/soft_signals.py` | Uses M365 control-address masking check plus target check. | HTTPS POST to `login.microsoftonline.com/common/GetCredentialType`; no key. | Label as positive M365 HTTPS confirmation, not SMTP `SEND`; preserve unusable/negative states. |
| `gather()` | `engine/soft_signals.py` | Aggregates Gravatar and M365 positive-only signals. | Gravatar and M365 HTTPS transitively. | Keep attempted sources and no-signal outcome visible. |
| `suggest_domain()` | `engine/verify.py` | Finds near-match common-provider typos locally. | None. | Warning signal only; never invent a replacement address. |
| `resolve_mxs()` | `engine/verify.py` | Resolves ordered MX hosts and distinguishes `ok`, `nomx`, `dnsfail`. | DNS MX/A via `dnspython`, configured nameservers. | Strong direct fit; preserve tri-state outcome. |
| `resolve_mx()` | `engine/verify.py` | Returns the first MX host/status wrapper. | DNS through `resolve_mxs()`. | Use only for domain mail posture, not mailbox confirmation. |
| `get_mx()` | `engine/verify.py` | Returns host-only MX wrapper. | DNS through `resolve_mx()`. | Prefer the status-preserving wrapper when building evidence. |
| `classify_rejection()` | `engine/verify.py` | Classifies an SMTP response text locally as recipient/policy/unclear. | None. | Only useful for a separately approved SMTP path; do not enable that path here. |
| `log()` | `research/contact_audit.py` | Thread-safe stderr logging. | None. | Replace/bridge with structured sale_agents logging if reused. |
| `now()` | `research/contact_audit.py` | Returns current UTC ISO timestamp. | Local clock. | Adapter should use ingestion time as `retrieved_at`; source observation time must not be invented. |
| `norm_domain()` | `research/contact_audit.py` | Normalizes scheme, path and `www.` prefix. | None. | Reuse only with the existing domain normalization contract. |
| `fetch()` | `research/contact_audit.py` | Fetches target HTML/text and follows redirects. | `requests` to supplied target URL. | Function is FREE by policy, but new adapter HTTP must use `httpx`; preserve error/status instead of empty-success collapse. |
| `strip_tags()` | `research/contact_audit.py` | Removes HTML tags for text extraction. | None. | Pure parser utility. |
| `find_policy_urls()` | `research/contact_audit.py` | Finds privacy/legal URLs from homepages or fixed paths. | HTTPS to the target company website via `fetch()`. | Enforce sale_agents `CrawlPolicy`, robots and low concurrency around it. |
| `extract_contacts()` | `research/contact_audit.py` | Extracts wanted local-part addresses and filters artifacts/noise. | Local parsing plus DNS MX checks for split-domain candidates. | Source URL/excerpt must be attached; external-counsel domains remain separate observations. |
| `read_security_txt()` | `research/contact_audit.py` | Reads RFC 9116 security contact addresses. | HTTPS to target `security.txt` paths. | Preserve exact URL and retrieval timestamp; no mailbox verification implied. |
| `load_done()` | `research/contact_audit.py` | Reads completed domain IDs from local JSONL. | Local file read. | Not a replacement for the main database/run ledger. |
| `report()` | `research/contact_audit.py` | Aggregates local JSONL audit rows and prints counts. | Local file/stdout. | Reporting only; no contact persistence contract. |
| `run()` | `research/dmarc_survey.py` | Runs domain audits and appends JSONL. | DNS through `audit_domain()`, local files. | Default `workers=16` violates the max-two-concurrent rule; cap before any reuse. |
| `report()` | `research/dmarc_survey.py` | Aggregates local DMARC/SPF/DKIM results. | Local file/stdout. | Reporting only. |
| `main()` | `research/dmarc_survey.py` | Parses survey/report arguments and runs the DNS survey. | Local files plus DNS through `run()`. | Only a bounded, rate-limited DNS utility if later approved. |
| `looks_like_person()` | `research/exec_contacts.py` | Filters role locals and recognizes person-shaped locals. | None. | Classification does not establish a person identity. |
| `nearby_title()` | `research/exec_contacts.py` | Finds a title near an address in already-fetched text. | None. | Keep same-page/block evidence; proximity alone is not identity proof. |
| `exec_urls()` | `research/exec_contacts.py` | Finds executive/IR/press/governance URLs. | Target website HTTPS through `fetch()`. | Enforce crawl policy and retain each fetched URL. |
| `report()` | `research/exec_contacts.py` | Counts local named/dead/titled rows and prints the report. | Local JSONL read/stdout. | Reporting only; no new network or persistence contract. |
| `candidate_names()` | `research/find_founders.py` | Extracts names near leadership titles from target pages. | Target website HTTPS. | Free observation only; persist name/title only with page URL/excerpt/timestamp. |
| `patterns()` | `research/find_founders.py` | Generates deterministic email patterns from a name. | None. | Never show/persist as a contact until a permitted verifier confirms it. |
| `confirm_founder()` | `research/find_founders.py` | Confirms a pattern through M365 after tenant masking control. | DNS MX plus M365 HTTPS; no API key and no SMTP fallback. | Best free decision-maker candidate; current output lacks source URL/time and needs an adapter wrapper. |
| `main()` | `research/find_founders.py` | Parses inputs and runs founder confirmation into a local CSV. | Target HTTPS, DNS, M365 HTTPS and local file I/O. | Safe network class, but cap its default concurrency before reuse and add provenance to adapter output. |
| `team_urls()` | `research/find_people.py` | Finds team/about links and fixed team paths. | Target website HTTPS. | Safe only as website discovery; enforce crawl/robots budgets. |
| `plausible_name()` | `research/find_people.py` | Filters obvious non-name tokens. | None. | Local heuristic, not an observed identity by itself. |
| `people_on_page()` | `research/find_people.py` | Pairs page names with nearest job titles. | None. | Retain same-page evidence and mark extraction confidence/provenance. |
| `parse_pack()` | `research/verify_findings.py` | Parses local Markdown packs into rows. | Local file read. | Not a source adapter; only useful for legacy offline review. |
| `still_published()` | `research/verify_findings.py` | Re-fetches a supplied evidence URL and checks address presence. | HTTPS to the supplied evidence URL. | Preserve fetch failures; do not convert unavailable page to “not published”. |

## RISKY Capabilities (disabled by default)

Risky functions are free in monetary terms but carry Bing ToS, active SMTP,
IP-reputation or cloud-blocking risk. A future adapter must guard them with an
explicit flag and raise a clear `CapabilityDisabled` error while disabled; it
must not return an empty success result.

| Function | Module | Risk | Flag to enable | What happens if called while disabled |
|---|---|---|---|---|
| `classify()` | `engine/backtest.py` | Calls `verify()` concurrently, which can reach SMTP port 25. | `ENABLE_SMTP_PROBE` | Raise `CapabilityDisabled("ENABLE_SMTP_PROBE")`. |
| `main()` | `engine/backtest.py` | Runs the risky verification batch. | `ENABLE_SMTP_PROBE` | Refuse the run before network work. |
| `main()` | `engine/benchmark.py` | Runs live verification over hardcoded addresses. | `ENABLE_SMTP_PROBE` | Refuse the benchmark. |
| `egress_smtp_open()` | `engine/verify.py` | Tests whether outbound SMTP port 25 is reachable. | `ENABLE_SMTP_PROBE` | Raise `CapabilityDisabled("ENABLE_SMTP_PROBE")`. |
| `resolve_unknown()` | `engine/verify.py` | Tries secondary MX hosts and resolves an unknown mailbox result. | `ENABLE_SMTP_PROBE` | Raise `CapabilityDisabled("ENABLE_SMTP_PROBE")`. |
| `verify()` | `engine/verify.py` | Full mailbox verification that can activate port-25 probing. | `ENABLE_SMTP_PROBE` | Raise `CapabilityDisabled("ENABLE_SMTP_PROBE")`. |
| `probe()` | `research/contact_audit.py` | Calls Verdict verification and may open SMTP port 25 twice. | `ENABLE_SMTP_PROBE` | Raise `CapabilityDisabled("ENABLE_SMTP_PROBE")`. |
| `audit_domain()` | `research/contact_audit.py` | Calls `probe()` for published and optionally inferred addresses. | `ENABLE_SMTP_PROBE` | Refuse the contact audit; do not return empty contacts. |
| `run()` | `research/contact_audit.py` | Batch wrapper around risky `audit_domain()`. | `ENABLE_SMTP_PROBE` | Refuse before submitting work. |
| `main()` | `research/contact_audit.py` | CLI batch wrapper that can run `probe()`. | `ENABLE_SMTP_PROBE` | Refuse before network work. |
| `audit()` | `research/exec_contacts.py` | Probes named contacts through SMTP port 25. | `ENABLE_SMTP_PROBE` | Refuse the audit. |
| `run()` | `research/exec_contacts.py` | Concurrent wrapper around risky executive audits. | `ENABLE_SMTP_PROBE` | Refuse before submitting work. |
| `main()` | `research/exec_contacts.py` | CLI wrapper around risky audits. | `ENABLE_SMTP_PROBE` | Refuse before network work. |
| `find_for_domain()` | `research/find_people.py` | Calls both Bing harvest and `verify()` SMTP paths. | `ENABLE_BING_SEARCH` + `ENABLE_SMTP_PROBE` | Refuse unless both explicit gates are enabled; never silently downgrade to empty. |
| `main()` | `research/find_people.py` | Batch wrapper around `find_for_domain()`. | Both flags above | Refuse before submitting work. |
| `reprobe()` | `research/verify_findings.py` | Re-verifies addresses and can open SMTP port 25. | `ENABLE_SMTP_PROBE` | Refuse the re-check. |
| `assess()` | `research/verify_findings.py` | Combines HTTP re-fetch with risky mailbox re-probe. | `ENABLE_SMTP_PROBE` | Refuse before rechecking. |
| `main()` | `research/verify_findings.py` | Batch wrapper around risky assessment. | `ENABLE_SMTP_PROBE` | Refuse before submitting work. |

Private risky helpers that must remain gated include:

- `engine.discovery._bing()` — Bing HTML scraping; use `ENABLE_BING_SEARCH` and raise `CapabilityDisabled` while disabled.
- `engine.verify._rcpt()` and `_probe_multi()` — direct MX port-25 RCPT probing.
- `engine.verify._test_egress()` and `egress_smtp_open()` — port-25 reachability checks.
- `engine.verify._probe_port()` — active SMTP RCPT attempt on port 587; not port 25, but still an active SMTP probe.
- `engine.verify._classify_domain_uncached()` — random-mailbox catch-all probe.

## MIXED Capabilities (partly free, partly risky)

| Function | Module | Free sub-path | Risky sub-path | Integration approach |
|---|---|---|---|---|
| `main()` | `engine/__main__.py` | `check`, `audit`, local help and local backtest parsing. | `verify`, `backtest` verification and `mcp verify_email`. | Do not expose this dispatcher directly; expose only explicitly classified adapter methods. |
| `harvest()` | `engine/discovery.py` | Fetches company-owned website paths and extracts observed domain emails. | Calls `_bing()` for Bing search harvesting. | Split website-only crawling from Bing; website portion still needs provenance/failure status. |
| `call_tool()` | `engine/mcp_server.py` | `precheck_email` and `audit_domain` paths. | `verify_email` can trigger SMTP/soft-signal verification. | Do not reuse the MCP surface as the adapter; wrap individual capabilities with policy. |
| `handle()` | `engine/mcp_server.py` | JSON-RPC protocol handling and safe DNS tools. | Tool calls can reach `verify_email` and active SMTP. | Keep internal-only if used; gate selected tool names before dispatch. |
| `main()` | `engine/mcp_server.py` | Stdio protocol loop. | Transitive risky `verify_email`. | Not a sale_agents CLI integration surface; use `BaseSource`/internal endpoint instead. |
| `classify_domain()` | `engine/verify.py` | MX resolution plus consumer/enterprise/disposable/gateway classification. | Random catch-all mailbox probe via SMTP port 25. | Required DNS-only wrapper: resolve MX, match provider/gateway lists, and stop before catch-all probing. |

`verify()` is intentionally in the RISKY table rather than MIXED: although it
has DNS and HTTPS-only branches, the public operation is a mailbox verifier and
can activate SMTP port 25 when egress is open. `classify_domain()` is the
explicit MIXED exception because its DNS classification sub-path is independently
useful and can be cleanly separated from catch-all detection.

## PAID Capabilities (disabled, require credentials)

| Function | Module | Provider | Rough cost | How to enable |
|---|---|---|---|---|
| `send_resend()` | `research/send_pitches.py` | Resend | Plan/key dependent; the kickoff reference lists approximately `$0.50/1,000` emails, but current pricing must be verified before use. | Set `RESEND_API_KEY` and explicitly enable sending. This remains DROP/out of scope for sale_agents. |

No current Verdict engine/research function calls Hunter, Apollo or ZeroBounce.
Any future integration of those providers is PAID and must remain disabled by
default, use an explicit allowlist/feature flag, and record blocked calls in the
existing sale_agents provider ledger. Supabase is not used by the audited Python
engine/research functions; it would be a separately approved storage decision,
not a free capability classification here.

## DROP — Out of Scope (outbound messaging)

These modules are excluded from integration entirely and are not included in the
76-row public capability count:

- `research/send_pitches.py` — sends email through user SMTP or Resend. Its `send_resend()` operation is listed above as PAID for visibility.
- `research/outreach_pack.py` — generates outbound finding packs and draft emails.
- `research/media_pitch.py` — generates media pitch packs.
- `research/campaign.py` — composes and sends outreach campaigns, including a ledger and Resend path.
- `research/build_drafts.py` — builds outbound draft JSON from packs.

No Slice 2 adapter should import these modules, register their commands, or
reuse their outbound paths.

## Guard Implementation (VerdictSource adapter)

The `VerdictSource` adapter in `apps/agent/sources/verdict_source.py` enforces
capability guards through a two-layer mechanism. Every risky or paid path
**raises** `CapabilityDisabled` — it never silently returns an empty result.

### Layer 1: `FREE_ONLY_LOCKDOWN`

`tools/provider_policy.py` exports `FREE_ONLY_LOCKDOWN = True`. While `True`,
the adapter's `_disabled()` method raises `CapabilityDisabled` for **every**
gated capability, regardless of per-flag environment variables. This is the
master kill switch. It cannot be overridden by an env var; it must be changed
in source code and re-deployed.

### Layer 2: Per-capability flags (env vars)

Even if `FREE_ONLY_LOCKDOWN` were set to `False`, each risky capability requires
its own environment variable set to `1`/`true`/`yes`/`on`:

| Flag | Gated adapter methods | Risk | How to enable |
|---|---|---|---|
| `ENABLE_BING_SEARCH` | `_bing_search()`, `find_for_domain()`, `find_people()` | Bing HTML scraping violates ToS; IP blocking risk | Set env `ENABLE_BING_SEARCH=1` **and** set `FREE_ONLY_LOCKDOWN = False` in source |
| `ENABLE_SMTP_PROBE` | `_verify_smtp()`, `verify()`, `verify_email()`, `_rcpt()`, `_probe_multi()`, `_probe_port()`, `_test_egress()`, `egress_smtp_open()`, `resolve_unknown()`, `probe()`, `reprobe()`, `assess()` | Active SMTP port 25/587 probing; sender reputation damage; cloud provider blocking | Set env `ENABLE_SMTP_PROBE=1` **and** set `FREE_ONLY_LOCKDOWN = False` in source |

### Enforcement contract

1. **Raises, never skips.** `_disabled()` raises `CapabilityDisabled(flag)` —
   callers see the exception and the exact flag name. An empty-success return
   would violate the "failures stay visible" rule.

2. **Double gate.** Even with both `FREE_ONLY_LOCKDOWN = False` and the env
   var enabled, the current adapter methods are intentionally stubs that raise
   `CapabilityDisabled(f"{flag} (implementation deferred)")`. A separately
   approved slice must implement the actual path.

3. **Tested.** `tests/test_verdict_source.py::test_risky_capabilities_raise_with_their_flag_names`
   confirms both `ENABLE_BING_SEARCH` and `ENABLE_SMTP_PROBE` raise with correct
   flag names. `tests/test_free_only_provider_lockdown.py` confirms the lockdown
   blocks all known paid providers.

4. **No silent degradation.** The adapter has no fallback code path. If a caller
   invokes a gated method, it gets `CapabilityDisabled` immediately — there is
   no "try paid, fall back to free" logic.

---

## Architecture Notes for Slice 2 (adapter design)

1. **`sale_agents` is a FastAPI service, not a CLI.** The adapter should expose Verdict capabilities through a source class following `apps/agent/sources/base.py` and/or an authenticated internal endpoint. Do not add an `argparse` command as the primary integration surface.

2. **Use the existing `BaseSource` convention.** `discover()` returns `list[RawCompany]`; `enrich()` returns `(EnrichedCompany, list[BusinessSignal])`. Inject `CacheManager` and `RateLimiter`, preserve organization context, and let runtime source failures remain visible.

3. **Use the existing `ProvenanceRecord` shape, not a custom result shape.** Required fields are `source`, `status`, `source_url`, `retrieved_at`, `parser_version`, with optional `source_record_date`, `license_note`, and `error`. Verdict's `source_url`/`fetched_at` concepts must map into this existing contract rather than introducing a parallel `{value, source_url, fetched_at, ...}` object.

4. **`FREE_ONLY_LOCKDOWN = True` already exists in `apps/agent/tools/provider_policy.py`.** The adapter must respect the existing provider policy and ledger. It must not bypass the guard by treating Verdict's network calls as an unregistered provider, and any future risky/paid flag must remain off by default.

5. **HTTP convention is `httpx`, not `requests`.** New adapter HTTP must use the sale_agents convention (`httpx`). Verdict's existing `requests` call may be isolated behind a later wrapper, but new code must not add another HTTP client convention or silently hide request errors.

6. **`classify_domain()` needs a DNS-only wrapper.** Resolve MX, match `CONSUMER_PROVIDERS`/`ENTERPRISE_GATES` and other deterministic domain signals, then stop. Do not call `_classify_domain_uncached()` if that would trigger the random-mailbox catch-all SMTP probe.

7. **No guessed data as fact.** `patterns()` and `candidates()` generate hypotheses. Only a permitted, source-labelled verification path may promote a candidate, and M365 confirmation must be labelled as HTTPS/M365 verification rather than SMTP `SEND`.

8. **Failures remain visible.** Verdict functions that return empty text or `signal: none` after exceptions need an adapter-level status/error record. DNS timeout is not “no record”; blocked website fetch is not an empty successful finding; M365 unavailability is not a negative mailbox result.

9. **Website scope must be bounded.** Use the existing crawl policy/robots handling, target-company host restrictions, low concurrency with a maximum of two concurrent requests, cache and rate limiter. Never reintroduce Bing through `harvest()` accidentally.

10. **Do not use Verdict's in-memory queue or outbound modules as the main product design.** Persistence and organization-scoped search records belong to the existing sale_agents data path in a later explicitly approved slice; this Slice 1 matrix authorizes no schema or database change.

