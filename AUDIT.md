# Verdict → sale_agents Slice 0 Audit

## Scope and evidence

This is a read-only Slice 0 audit based on the following source trees:

- `E:\mysales\verdict\backend\engine\` — 11 Python files, including the empty `__init__.py`.
- `E:\mysales\verdict\backend\research\` — 11 Python files.
- `E:\sale_agents\apps\agent\` — the FastAPI service entrypoint, package configuration, source conventions, provider policy and email-verification boundary.

No Verdict code was copied, imported, executed, tested against the network, or modified. No sale_agents code, tests, schema, dependencies, or configuration were modified. This document is the only artifact created for Slice 0.

The file inventory below records the public functions and the external effects observed in source. Private helpers are included where they are a security, provenance, or provider-risk boundary.

## Executive findings

1. Verdict is not only a FastAPI backend. Its reusable Python engine is also directly executable as `python -m engine`, with `verify`, `check`, `audit`, `backtest`, and `mcp` commands. The research directory contains separate `argparse` batch scripts.
2. `sale_agents` does not currently expose a standalone product CLI command registry through `argparse`, Typer, Click, or console scripts. Its operational entrypoint is `apps/agent/main.py`, a FastAPI app with authenticated `/internal/*` endpoints. A few benchmark/review utilities under `apps/agent/bench/` are separate `argparse` scripts.
3. `sale_agents` already has a source adapter convention: `BaseSource.discover()` returns `RawCompany` rows; `BaseSource.enrich()` returns an `EnrichedCompany` plus `BusinessSignal` rows. Provenance is represented by `ProvenanceRecord` and attached to `raw_data`.
4. `sale_agents` already declares `dnspython` and `beautifulsoup4`; it uses `httpx` for HTTP. Verdict research uses `requests`, so an adapter must not assume that dependency is already present in the sale_agents environment.
5. Verdict's DNS-only capabilities are the safest initial candidates: `audit_domain()`, `check_spf()`, `check_dmarc()`, `check_dkim()`, `check_mx()`, `check_mta_sts()`, `precheck()`, `resolve_mxs()`, `resolve_mx()`, and `classify_domain()` only use DNS or local deterministic logic.
6. Verdict's Microsoft 365 soft signal uses HTTPS, not SMTP port 25: `microsoft365()` calls `login.microsoftonline.com/common/GetCredentialType` after an MX check, and `gravatar()` calls `www.gravatar.com`. These are external network calls and need explicit provenance/failure handling in an adapter.
7. `engine.discovery.harvest()` is mixed-risk: it crawls company website paths and then calls private `_bing()`, which scrapes `https://www.bing.com/search`. `_bing()` is **RISKY: Bing ToS/reputation risk**. The website portion must be separated before reuse.
8. `engine.verify` and `research.contact_audit.probe()` use raw SMTP. `_rcpt()` connects to MX hosts on port 25; `classify_domain()` probes a random mailbox; `verify()` can reach those paths when egress is open. These are **RISKY: SMTP port-25/IP blacklist/cloud-block risk**.
9. `research.find_founders.confirm_founder()` is the clearest free decision-maker path: public website name/title extraction, deterministic pattern candidates, then M365 HTTPS confirmation. Its current CSV output does not include `source_url` or `fetched_at`, so it cannot be adopted as-is under the sale_agents provenance contract.
10. `research.find_people.find_for_domain()` combines website scraping, Bing harvesting, pattern generation and `verify()`. It is therefore not a free-safe function as a whole even though individual pieces are free or local.
11. `research.campaign.py`, `outreach_pack.py`, `media_pitch.py`, `build_drafts.py`, and `send_pitches.py` are outbound/draft/pitch workflows. They are out of scope for this integration. `send_pitches.send_resend()` requires a Resend API key and sends mail; `send_pitches` also sends through SMTP credentials.
12. No Apollo or Hunter API call was found in the audited Verdict `engine/` or `research/` Python files. The alternative is public-web/DNS/M365/SMTP-based logic, not a provider contact database.

## Verdict dependency and runtime notes

`E:\mysales\verdict\backend\requirements.txt` declares:

- `dnspython>=2.6` — DNS resolver calls.
- `requests>=2.31` — research HTTP fetching.
- `fastapi`, `uvicorn[standard]`, `pydantic` — backend service files outside the audited engine/research integration surface.

The audited engine and research code otherwise uses Python standard-library modules including `argparse`, `concurrent.futures`, `datetime`, `hashlib`, `json`, `os`, `re`, `smtplib`, `socket`, `threading`, `time`, `urllib`, and `uuid`.

The repository `LICENSE` is MIT. Any future copied substantial portions must retain the MIT copyright/license notice. Slice 0 did not copy code.

## Verdict `engine/` inventory

### `engine/__init__.py`

Empty package initializer. No functions, imports, or external calls.

### `engine/__main__.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `main(argv=None)` | Dispatches `verify`, `check`, `audit`, `backtest`, and `mcp`; prints JSON for the first three; returns exit code 1 for an `UNKNOWN` verdict. | Imports and invokes the selected engine module. Network effects are transitive through `verify`, `precheck`, or `audit_domain`; `backtest` reads a local file; `mcp` uses stdin/stdout. Standard library only in this file. |

CLI commands observed:

- `python -m engine verify <email>` → `engine.verify.verify()`.
- `python -m engine check <email>` → `engine.precheck.precheck()`.
- `python -m engine audit <domain>` → `engine.domain_audit.audit_domain()`.
- `python -m engine backtest <file> [--sent <file>]` → local file parsing plus verification.
- `python -m engine mcp` → JSON-RPC over stdio.

### `engine/backtest.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `load_addresses(path)` | Extracts and de-duplicates email-shaped strings from a local text/CSV/bounce file. | Local `open()` only; standard library. |
| `classify(addresses, workers=6)` | Verifies addresses concurrently and records `ERROR` rows instead of raising them. | `ThreadPoolExecutor`; each `verify()` call is transitively DNS/SMTP/HTTPS. Sleeps between completed work. |
| `report(bounced, sent_total)` | Prints caught/unknowable/alive counts and returns a summary dict. | No external call; stdout only. |
| `main(argv)` | Parses local input paths, runs classification, optionally prints JSON. | Local file reads; transitive verification calls. |

Risk: the batch path can trigger SMTP port-25 probing through `verify()`.

### `engine/benchmark.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `main()` | Runs `verify()` over the hardcoded ground-truth addresses and prints precision/recall/F1. | Transitive DNS, SMTP port 25, and soft-signal HTTPS calls. Standard library otherwise. |

Risk: benchmark execution is live-network verification, not an offline test.

### `engine/discovery.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `harvest(domain)` | Fetches a fixed set of company paths on `domain` and `www.domain`, extracts domain-matching emails, then adds emails found by `_bing()`. | HTTPS website requests through `_fetch()`; `https://www.bing.com/search?q=...` through `_bing()`; sleeps. Standard library `urllib`. |
| `local_pattern(local)` | Converts an observed local-part into a simple pattern such as `f.w` or `w.w`. | Local deterministic logic only. |
| `candidates(domain, found, person)` | Builds candidate email addresses from observed local-part patterns and fallback patterns. | Local deterministic string generation only. It generates hypotheses, not observed facts. |

Private risk boundaries:

- `_fetch(url, timeout=15)` performs unauthenticated HTTP(S) with `urllib.request` and returns an empty string on any exception; failure is therefore collapsed unless the caller adds its own status.
- `_bing(q)` calls Bing HTML search at `https://www.bing.com/search` and also returns an empty string on failure. **RISKY: Bing scraping / ToS and reputation risk.**

`harvest()` is mixed-risk and must not be treated as a free-safe adapter method until the Bing branch is separated or disabled visibly.

### `engine/domain_audit.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `check_spf(domain)` | Evaluates SPF TXT records, duplicate records, lookup count and terminal policy. | DNS TXT via `dnspython` against hard-coded resolver nameservers `8.8.8.8` and `1.1.1.1`, with retries. |
| `check_dmarc(domain)` | Evaluates `_dmarc.<domain>` TXT, policy and `rua`. | DNS TXT via `dnspython`. |
| `check_dkim(domain)` | Tries a fixed list of DKIM selectors and returns pass/warn/unknown. | DNS CNAME/TXT via `dnspython`, up to 35 selector lookups, with retry behavior in `_cname_or_txt()`. |
| `check_mx(domain)` | Uses `resolve_mx()` and labels MX presence/gateway. | DNS MX through `engine.verify.resolve_mx()`. |
| `check_mta_sts(domain)` | Checks `_mta-sts.<domain>` TXT for `v=STSv1`. | DNS TXT via `dnspython`. |
| `audit_domain(domain)` | Normalizes a domain, runs MX/SPF/DMARC/DKIM/MTA-STS, rescales a score when checks are unknown, and returns checks/grade/headline. | Transitive DNS calls only; no HTTP or SMTP in this module. |

Private helpers `_resolver()`, `_txt()`, and `_cname_or_txt()` implement DNS retries and preserve `unknown`/`dnsfail` in the result rather than treating a resolver failure as a missing record.

### `engine/mcp_server.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `call_tool(name, args)` | Dispatches MCP tools `verify_email`, `precheck_email`, and `audit_domain`. | Transitive calls to `verify`, `precheck`, or `audit_domain`; standard library JSON only. |
| `handle(req)` | Handles JSON-RPC `initialize`, `tools/list`, `tools/call`, and `ping`; converts tool exceptions into `isError` tool output. | No direct network call; transitive tool effects. |
| `main()` | Reads JSON-RPC lines from stdin and writes responses to stdout. | Stdio only; transitive tool effects. |

The advertised `verify_email` tool can perform a real SMTP probe when `verify()` reaches that path. This is not a no-network MCP tool.

### `engine/precheck.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `precheck(email)` | Checks syntax, near-miss provider typo, disposable domain, MX, role account, gateway, provider, SPF and DMARC; returns `DEAD`, `RISKY`, `PLAUSIBLE`, or `UNKNOWN`. | DNS MX/TXT through `engine.verify.resolve_mx()` and local `dnspython` TXT lookup. No SMTP connection. |

Private `_txt(domain, prefix)` performs DNS TXT and returns an empty list on any exception; the top-level verdict still distinguishes some DNS failures via MX status but TXT failure detail is not preserved.

### `engine/probe_queue.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `submit(email)` | Adds an email probe job to an in-memory bounded queue and returns an ID. | Local memory, lock and UUID only. |
| `claim(limit=5)` | Claims pending jobs for a worker and expires abandoned claims. | Local memory and time only. |
| `complete(job_id, result)` | Marks a claimed job done with the supplied result. | Local memory only. |
| `get(job_id)` | Returns a shallow copy of a job or `None`. | Local memory only. |
| `wait(job_id, timeout=20.0, interval=0.4)` | Polls an in-memory job until done or timeout. | Local sleep/memory only. |
| `stats()` | Returns queue/job/state counts and whether a worker token is configured. | Local memory; reads `VERDICT_WORKER_TOKEN` at import time. |
| `authorised(token)` | Accepts a worker only when `VERDICT_WORKER_TOKEN` is configured and matches. | Local token comparison. |

The queue does not itself open SMTP; it is coordination plumbing for a worker that would perform the risky probe elsewhere. State is lost on process restart.

### `engine/soft_signals.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `gravatar(email)` | Positive-only Gravatar signal: returns `real` only for HTTP 200, otherwise `none`. | GET `https://www.gravatar.com/avatar/<md5>?d=404&s=1` with `urllib.request`; no API key. Exceptions become `none`. |
| `is_microsoft365(mx)` | Checks whether an MX string contains `mail.protection.outlook.com`. | Local deterministic logic. |
| `microsoft365(email, mx)` | Requires an M365 MX, tests a random control address, then tests the target address; keeps only a positive discriminating result. | POST `https://login.microsoftonline.com/common/GetCredentialType` through `_m365_exists()`; JSON over HTTPS; no API key. Exceptions/unsupported result codes become `none`. |
| `gather(email, mx)` | Runs Gravatar then M365 and returns the first positive signal plus attempted source results. | Transitive Gravatar and Microsoft HTTPS calls; local ordering logic. |

Private `_m365_exists(username)` is the direct Microsoft HTTPS call. It must not be described as mailbox proof without retaining the control-address masking check and source details.

### `engine/verify.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `egress_smtp_open()` | Caches whether outbound SMTP port 25 appears reachable; honors `EGRESS_SMTP_OPEN` and known cloud environment variables. | Private `_test_egress()` opens TCP connections to `gmail-smtp-in.l.google.com:25` and `outlook-com.olc.protection.outlook.com:25`; `socket` and environment. **RISKY: port-25 network probe.** |
| `suggest_domain(domain)` | Finds a near-match within two edits from a fixed common-provider list. | Local deterministic logic. |
| `resolve_mxs(domain, attempts=3)` | Resolves all MX hosts, handles null MX/A fallback, orders by preference, and distinguishes `ok`, `nomx`, and `dnsfail`. | DNS MX/A through `dnspython` using `8.8.8.8` and `1.1.1.1`; retries/sleeps. |
| `resolve_mx(domain, attempts=3)` | Backward-compatible first-MX wrapper around `resolve_mxs()`. | Transitive DNS only. |
| `get_mx(domain)` | Backward-compatible host-only wrapper. | Transitive DNS only. |
| `classify_domain(domain)` | Caches `_classify_domain_uncached()` and returns `DNSFAIL`, `NOMX`, `GATED`, `CATCHALL`, or `OK`. | DNS plus, except for gateway/no-MX/DNS-fail cases, a random-address SMTP probe through `_probe_multi()`. **RISKY: port 25.** |
| `classify_rejection(detail)` | Maps enhanced SMTP status/text to `recipient`, `policy`, or `unclear`. | Local deterministic logic. |
| `resolve_unknown(email, domain, mx, mxs, primary_detail)` | Tries secondary MX hosts, then uses DNS evidence to return `SEND`, `DEAD`, `PLAUSIBLE`, or `UNKNOWN` without claiming DNS proves a mailbox. | Secondary `_rcpt()` calls on SMTP port 25; DNS TXT/MX; **RISKY: port 25.** |
| `verify(email)` | Cached top-level verifier; runs syntax/disposable/role/typo checks, consumer fast path, egress check, domain classification, SMTP probing when available, and soft signals when SMTP is unavailable. | DNS, SMTP port 25, and possibly Gravatar/M365 HTTPS via `_add_soft_signal()`. **RISKY: transitive port 25.** |

Important private risk boundaries:

- `_rcpt(mx, email, ...)` opens `smtplib.SMTP`, explicitly connects to `mx:25`, issues `HELO`, `MAIL FROM`, and `RCPT TO`. **RISKY: SMTP port 25, IP reputation/blacklist and cloud-block risk.**
- `_probe_multi()` calls `_rcpt()` across MX hosts.
- `_probe_port()` performs SMTP RCPT probing on port 587. It is not port 25, but it is still an active SMTP probe and is not a safe free-only adapter path.
- `_test_egress()` opens port-25 TCP connections.
- `_classify_domain_uncached()` creates a random fake mailbox and probes it to detect catch-all behavior.
- `_spf_txt()` and `_dmarc_published()` perform DNS lookups and collapse exceptions to empty/false.
- `_add_soft_signal()` invokes `soft_signals.gather()` for plausible/unknown results and preserves the main verdict while adding positive-only confirmation.

## Verdict `research/` inventory

### `research/contact_audit.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `log(*a)` | Thread-safe stderr logging. | Local lock/stdout stream only. |
| `now()` | Returns current UTC ISO timestamp to seconds. | Local clock. |
| `norm_domain(d)` | Removes scheme, path and `www.` prefix. | Local string logic. |
| `fetch(url, timeout=12)` | Fetches a page, follows redirects, accepts HTML/text, caps body at 900,000 chars, and returns `(final_url, text)`. | `requests.get()` to the supplied URL; exceptions/status/content-type failures return empty text. No robots check is visible in this function. |
| `strip_tags(html)` | Removes HTML tags with a regex. | Local logic. |
| `find_policy_urls(domain)` | Follows privacy/legal-like homepage links or tries a fixed policy-path list, returning at most six URLs. | HTTPS requests to the target domain via `fetch()`; URL joining via standard library. |
| `extract_contacts(html, locals_wanted)` | Extracts cleaned mailto/text addresses, filters noise and wanted local-parts, and uses MX lookups to resolve markup-split address candidates. | Local regex/HTML text processing plus `engine.verify.resolve_mx()` DNS calls. It accepts external-counsel domains by design. |
| `read_security_txt(domain)` | Reads security.txt files and extracts `Contact: mailto:` values. | HTTPS GET to `https://<domain>/.well-known/security.txt` and `/security.txt` via `fetch()`. |
| `probe(email, confirm_delay=20.0)` | Verifies an address and, on `DEAD`, waits then clears the cache and verifies a second time; disagreement becomes `UNKNOWN`. | `get_mx()` and `engine.verify.verify()`; may issue SMTP port-25 probes and soft-signal HTTPS. **RISKY: SMTP port 25.** |
| `audit_domain(domain, include_inferred=True)` | Finds privacy/security contacts, optionally adds inferred `abuse@` and `security@`, probes each, and returns rows. | Target-domain HTTPS, DNS, and transitive SMTP through `probe()`. Inferred addresses are not observed contacts and must not be stored as facts. |
| `load_done(path)` | Reads completed domain names from local JSONL, ignoring malformed lines. | Local file read. |
| `run(domains, out, workers, include_inferred)` | Resumes a JSONL audit with a thread pool and appends rows. | Local file write plus all `audit_domain()` network effects; worker count is caller-controlled. |
| `report(path)` | Reads JSONL and prints aggregate counts. | Local file read/stdout. |
| `main()` | Parses `--domains`, `--out`, `--workers`, `--no-inferred`, `--limit`, and `--report`; runs or reports. | Local files plus transitive fetch/DNS/SMTP. |

Private `_clean_local()` and `_spliced_role()` are local extraction guards. `fetch()` and `probe()` currently hide some failures in empty text or generic verdicts; an adapter must preserve failure state visibly.

### `research/dmarc_survey.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `run(domains, out, workers)` | Resumes a JSONL domain survey and runs `engine.domain_audit.audit_domain()` concurrently. | Local JSONL read/write plus DNS lookups from `audit_domain()`. Default `workers=16`, which exceeds the integration prompt's max-two-concurrent-request rule and must not be reused unchanged. |
| `report(path)` | Aggregates mail-accepting domains, DMARC/SPF/DKIM statuses, grades and spoofable counts. | Local JSONL read/stdout. |
| `main()` | Parses domain input/report arguments and calls `run()` or `report()`. | Local files plus transitive DNS. |

### `research/exec_contacts.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `looks_like_person(local)` | Filters role mailboxes and recognizes person-shaped local-parts. | Local logic. |
| `nearby_title(text, addr, window=320)` | Finds an executive title near an address in page text. | Local regex/text logic. |
| `exec_urls(domain)` | Finds executive/IR/press/governance links and adds fixed paths, capped at 12. | HTTPS target-domain fetches via `contact_audit.fetch()`. |
| `audit(domain)` | Requires MX, stops on catch-all, extracts same-domain person-shaped addresses, associates nearby titles, and probes them. | DNS, target-domain HTTPS, and `contact_audit.probe()` → SMTP port 25. **RISKY: port 25.** |
| `run(domains, out, workers)` | Resumes JSONL and audits domains concurrently. | Local file I/O plus transitive target HTTP/DNS/SMTP. |
| `report(path)` | Counts named/dead/titled rows and prints details. | Local JSONL read/stdout. |
| `main()` | Parses domain/output/report options and runs/report results. | Local files plus transitive network calls. |

### `research/find_founders.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `candidate_names(domain)` | Fetches fixed about/team paths, extracts capitalized names near leadership titles and returns up to five. | HTTPS target-domain fetches via `contact_audit.fetch()`. |
| `patterns(first, last, dom)` | Generates six deterministic email-pattern candidates. | Local string generation only; candidates are guesses until verified. |
| `confirm_founder(domain)` | Requires M365 MX, rejects masked tenants using a random control, then returns the first pattern confirmed by M365. | DNS MX; HTTPS POST to Microsoft GetCredentialType through `_m365_exists()`. No SMTP fallback. |
| `main()` | Parses domains/output/workers/limit, runs concurrent confirmation and writes CSV. | Local file I/O, target HTTPS, DNS, Microsoft HTTPS. |

This is a strong free candidate after adaptation, but the returned row and CSV contain domain/name/email/MX only; the current implementation does not carry the page `source_url` or `fetched_at` required by sale_agents provenance.

### `research/find_people.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `team_urls(domain)` | Finds team/about links and adds fixed team paths, capped at eight. | HTTPS target-domain fetches via `contact_audit.fetch()`. |
| `plausible_name(first, last)` | Filters known non-name tokens and short tokens. | Local logic. |
| `people_on_page(text)` | Pairs names with the nearest job title, biased toward a title following the name. | Local regex/text logic. |
| `find_for_domain(domain, per_domain=2)` | Stops on catch-all, crawls team pages, harvests address patterns, generates candidates, verifies candidates, and returns confirmed or no-hit rows. | Target HTTPS; `engine.discovery.harvest()` → company pages plus **Bing scrape**; `engine.discovery.candidates()`; `engine.verify.verify()` → possible SMTP port 25/M365/Gravatar. **RISKY as a whole.** |
| `main()` | Concurrently runs `find_for_domain()` over a domain file and appends JSONL. | Local files plus transitive network calls. |

### `research/media_pitch.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `audit_outlet(domain)` | Finds media contacts, adds generic desk addresses, and probes them. | Target HTTPS, DNS, and `contact_audit.probe()` → SMTP port 25. **RISKY.** |
| `load_stats(path)` | Loads cached stats or scans local Markdown packs. | Local file reads. |
| `draft_pitch(outlet, stats, exclusive)` | Generates an outbound media pitch containing audit statistics. | Local string formatting only. |
| `render(pack, stats, exclusive)` | Renders a Markdown pitch pack. | Local formatting only. |
| `main()` | Runs outlet audits concurrently and writes Markdown pitch packs. | Local files plus target HTTPS/DNS/SMTP. |

This entire module is outbound messaging support and is **DROP / out of scope**.

### `research/outreach_pack.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `audit_target(domain)` | Audits MX/catch-all/gateway, extracts privacy/security contacts, adds generic front-desk addresses, and probes them. | Target HTTPS, DNS and SMTP port 25 through `probe()`. **RISKY.** |
| `draft_email(pack, company)` | Generates an outbound finding email. | Local string formatting only. |
| `render(pack, company)` | Renders an audit pack with a draft note. | Local formatting only. |
| `main()` | Concurrently writes one Markdown pack per target. | Local files plus transitive target HTTP/DNS/SMTP. |

This entire module is outbound/draft generation and is **DROP / out of scope**.

### `research/build_drafts.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `live_addresses(text)` | Extracts rows marked `SEND` from local Markdown. | Local regex only. |
| `pick(addrs)` | Selects a preferred role mailbox from local addresses. | Local deterministic logic. |
| `main()` | Reads local Markdown packs, builds `drafts.json`, and prints skipped/draft rows. | Local file reads/writes only; output is intended for outbound sending. |

This module is **DROP / out of scope** because it builds outbound drafts.

### `research/send_pitches.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `load_drafts(path)` | Loads and minimally validates local draft JSON. | Local file read. |
| `check_recipient(addr)` | Calls Verdict verification and decides whether a recipient is safe to send to. | Transitive DNS/SMTP/HTTPS through `verify()`. |
| `build(draft, sender)` | Builds an `EmailMessage`. | Local standard-library email formatting. |
| `send_resend(draft, sender, api_key)` | Sends one message through Resend and requires an API key. | POST `https://api.resend.com/emails` with bearer key. **PAID/credentialed outbound capability.** |
| `main()` | Dry-runs or sends via user SMTP 465/587 or Resend, with optional delay/limit. | SMTP with `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`; Resend HTTPS with `RESEND_API_KEY`; local files. **OUTBOUND, out of scope.** |

### `research/verify_findings.py`

| Function | Behavior | External calls/dependencies |
|---|---|---|
| `parse_pack(path)` | Parses local Markdown finding packs into dead/live/other rows. | Local file read. |
| `still_published(addr, evidence)` | Re-fetches an evidence URL and checks that an address is still present. | HTTP(S) to the evidence URL through `contact_audit.fetch()`. |
| `reprobe(addr)` | Clears the Verdict cache and re-verifies an address. | DNS, SMTP port 25 and possible soft-signal HTTPS. **RISKY.** |
| `assess(pack)` | Re-checks publication and mail verdict, classifying rows as PUBLISHABLE/WEAK/DROP. | Transitive HTTP/DNS/SMTP plus sleeps. |
| `main()` | Reads local Markdown packs concurrently, writes JSON, prints classifications. | Local files plus transitive network calls. |

## Risk flags requested by Slice 0

### RISKY — Bing search/scraping

- `engine.discovery._bing(q)` — direct Bing HTML scraping at `https://www.bing.com/search`.
- `engine.discovery.harvest(domain)` — calls `_bing()` after company-page crawling.
- `research.find_people.find_for_domain()` — calls `harvest()`, so it inherits the Bing risk.

Reason: free monetary cost does not remove search-engine ToS, IP reputation, or blocking risk. The integration prompt requires this path to be disabled/gated by default and never called silently.

### RISKY — SMTP / port 25

- `engine.verify._rcpt()` — direct `smtplib.SMTP` connection to `mx:25`.
- `engine.verify._probe_multi()` — calls `_rcpt()` across MX hosts.
- `engine.verify._test_egress()` / `egress_smtp_open()` — direct TCP checks to known MX hosts on port 25.
- `engine.verify._classify_domain_uncached()` / `classify_domain()` — probes a random mailbox to detect catch-all.
- `engine.verify.resolve_unknown()` — probes secondary MX hosts.
- `engine.verify.verify()` — reaches SMTP paths when egress is open.
- `research.contact_audit.probe()` — calls `verify()` and may repeat a DEAD result after a delay.
- `research.contact_audit.audit_domain()` — calls `probe()` for contacts and inferred addresses.
- `research.exec_contacts.audit()` — calls `probe()` for named addresses.
- `research.find_people.find_for_domain()` — calls `verify()` for generated candidates.
- `research.media_pitch.audit_outlet()` and `research.outreach_pack.audit_target()` — call `probe()`.
- `research.verify_findings.reprobe()` — calls `verify()`.
- Batch/benchmark/MCP callers that transitively invoke the above are also risky.

`engine.verify._probe_port()` uses SMTP on port 587. It is not port 25, but it is still active SMTP probing and must remain outside a free-only adapter unless separately approved.

## External-call and failure observations

| Call family | Hosts/targets | Failure behavior observed | Integration implication |
|---|---|---|---|
| DNS | `8.8.8.8`, `1.1.1.1`, or resolver defaults in `precheck` | Some helpers preserve `dnsfail`; others return empty/false on exceptions. | Preserve `UNKNOWN`/`dnsfail`; do not turn resolver failure into “no record” or “no contact”. |
| Website HTTP | Target company URLs, mostly HTTPS | `discovery._fetch()` and `contact_audit.fetch()` return empty text on exceptions/non-200/non-text. | Adapter must add explicit error/status/provenance instead of treating empty text as a successful empty result. |
| Bing | `www.bing.com/search` | Empty string on exception. | RISKY and disabled by default. |
| Microsoft M365 | `login.microsoftonline.com/common/GetCredentialType` | `None`/`signal: none` on exceptions or unusable result; control tenant masking is checked. | Keep only positive discriminating results and label as HTTPS/M365 confirmation, not SMTP `SEND`. |
| Gravatar | `www.gravatar.com/avatar/...` | 404/exception becomes positive-only `none`. | Preserve that no signal is not proof of invalidity. |
| SMTP | Target MX on port 25; submission provider on 465/587 for sending | `UNKNOWN`, `RISKY`, or generic errors depending on path; active network side effect. | Gated/risky; never silently enabled. |
| Resend | `api.resend.com/emails` | Raises on HTTP/error/no response ID. | Paid/credentialed outbound; do not integrate. |

## Existing `sale_agents` CLI/service inventory

### Entrypoint and command structure

`apps/agent/main.py` creates a FastAPI application (`app = FastAPI(...)`). No `argparse`, Typer, Click, or console-script command registry was found in the product service package. The observed HTTP entrypoints are:

| Endpoint | Behavior | Output shape |
|---|---|---|
| `POST /internal/website/preview` | Authenticated website crawl and evidence-backed contact extraction. | JSON with `status`, optional `website`, `companyName`, `contacts`, `sources`, `crawl`, and `paidApiCalls`. Denials return `NOT_ALLOWED` with a visible reason. |
| `GET /health` | Reports service, Redis configuration/reachability, and graph readiness. | JSON health object. |
| `POST /internal/cache/clear` | Authenticated cache invalidation. | JSON with cleared mode/namespaces/count. |
| `POST /internal/campaigns/dispatch` | Builds campaign state and uses Celery only when explicitly configured/reachable; otherwise schedules an in-process async graph run. | Pydantic `DispatchCampaignResponse`: queued status, campaign/org/mode/task/execution mode. |
| `POST /internal/companies/{company_id}/research` | Loads organization-scoped company context and schedules a single-company graph run. | JSON queued status/company/org/task/execution mode. |
| `POST /internal/leads/{lead_id}/enrich` | Requires internal auth, organization/lead ownership and assigned sales-rep checks; runs forced free-only enrichment with in-flight dedupe. | JSON job with `QUEUED` status, `freeOnly: true`, `paidApiCalls: 0`. |
| `GET /internal/leads/{lead_id}/enrich/status` | Repeats actor/organization checks and returns latest enrichment job. | JSON status/job or `NOT_STARTED`. |

Internal routes use `require_internal_caller()`: configured shared secret or loopback-only access when no secret is configured. This boundary must be preserved for any future endpoint or CLI bridge.

### Async execution and persistence

- `lifespan()` builds the agent graph and tracks background tasks.
- Campaign dispatch strips internal-only config keys before building runtime state, retains `org_id`, and selects Celery or in-process execution.
- Single-lead enrichment uses `run_scope(org_id)`, explicit `free_only=True`, website source filtering, and `DatabaseClient.persist_lead_enrichment()`.
- The current service is already organized around organization-scoped data and provider-call accounting. A Verdict adapter must pass through this accounting/provenance model rather than create a parallel unscoped path.

### Existing source/adapter convention

`apps/agent/sources/base.py` defines:

- `ProvenanceRecord`: `source`, `status`, `source_url`, `retrieved_at`, optional `source_record_date`, optional `license_note`, `parser_version`, and optional `error`.
- `build_provenance_record(...)`: normalizes ingestion time to timezone-aware UTC and returns JSON mode data.
- `attach_provenance(raw_data, record)`: appends a record under `raw_data["provenance"]`.
- `append_run_provenance(query_params, record)`: appends source records under `_source_provenance`.
- `BaseSource`: injectable `CacheManager` and `RateLimiter`; `discover()` returns `list[RawCompany]`; `enrich()` returns `(EnrichedCompany, list[BusinessSignal])`; runtime source failures reduce source reliability visibly.

The existing module convention is therefore source-class based, async at the service boundary, Pydantic-model based for company/evidence data, and provenance-first. It is not a plain result-dict-only CLI convention.

### Existing provider and email-verification conventions

- `apps/agent/tools/provider_policy.py` has `FREE_ONLY_LOCKDOWN = True` and records blocked known-provider calls in the provider ledger. Apollo, Hunter, ZeroBounce, Serper, Tavily, Brave, Google Places and LLM providers are known provider names.
- `apps/agent/tools/email_verify.py` performs syntax and DNS/MX checks, optionally attempts ZeroBounce only when policy allows, and falls back to `LIKELY_VALID`/`UNVERIFIED` rather than fabricating `VERIFIED` from MX alone.
- `apps/agent/pyproject.toml` and `requirements.txt` already include `dnspython` and `beautifulsoup4`; HTTP convention is `httpx`, not Verdict's `requests`.
- `CacheManager` and `RateLimiter` are injected into source classes. A future Verdict integration should use these seams and preserve the current provider ledger/status semantics.

### Separate benchmark/review command utilities

`apps/agent/bench/review_cohort.py`, `apps/agent/bench/run_bench.py`, and the ICP review scripts use Python `argparse` and are not the main sales-agent product CLI. Their presence does not establish an existing `sale_agents enrich` command.

## Slice 0 decision boundary

### Candidate free capabilities, subject to a later adapter slice

- DNS posture: `audit_domain()` and its individual checks.
- DNS-tier email precheck: `precheck()` and `resolve_mxs()`/`resolve_mx()`.
- Domain classification only if catch-all detection is explicitly removed or separately gated; the current implementation can issue SMTP probes.
- M365 HTTPS positive-only signal: `is_microsoft365()`, `_m365_exists()`, `microsoft365()`, `gather()` with explicit endpoint/source/failure provenance.
- Website-only contact extraction: `contact_audit.fetch()`, `strip_tags()`, `find_policy_urls()`, `extract_contacts()`, and `read_security_txt()` after replacing silent failures with visible statuses and enforcing the sale_agents crawl policy.
- Founder/team page observation: `candidate_names()`, `people_on_page()`, `candidate_names()`-style parsing, with source URL and retrieved timestamp carried through.
- M365-confirmed pattern result: `confirm_founder()` only after removing its provenance gap and retaining the observed name/title page source.

### Explicitly not candidates for the free adapter

- `_bing()` and any caller that invokes it — Bing risk.
- `_rcpt()`, `_probe_multi()`, `_probe_port()`, `probe()`, and any caller that can activate them — SMTP risk.
- `research/campaign.py`, `outreach_pack.py`, `media_pitch.py`, `build_drafts.py`, `send_pitches.py` — outbound/draft/send behavior.
- `send_resend()` — credentialed external sending API.
- Verdict's in-memory `probe_queue` as a persistence layer — process-local and not the sale_agents main database.

## Slice 0 completion statement

`AUDIT.md` is complete for the requested read-only audit. No Slice 1 capability matrix, adapter, CLI command, database write, dependency change, live provider call, live website call, SMTP probe, or test run was started.
