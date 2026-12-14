# TASK.md — Verdict → sale_agents Integration (Free-First, Evidence-Safe)

> **Replaces the current Redis-reconnect-only scope.** This TASK authorizes integrating the
> useful **free** Python capabilities from `E:\mysales\verdict\backend` into the existing
> `E:\sale_agents` CLI agent. Work proceeds in bounded slices; do only the active slice.

---

## Objective
Expose Verdict's free company-search / domain audit / email + decision-maker discovery through
`sale_agents`' existing CLI, so a sales rep can discover and verify leads with full provenance —
**without** any outbound messaging and **without** any silent paid API calls.

## Non-negotiable Rules (apply to every slice)
1. **No guessed data as fact.** A pattern-guessed email/person is surfaced ONLY if verified
   (e.g. Verdict's M365 `GetCredentialType` HTTPS check) and clearly labeled `Verified (Pattern)`.
   Otherwise it is dropped, not shown.
2. **Provenance always.** Every contact/finding carries `source_url` + `fetched_at`. Failures are
   returned and visible — never swallowed or silently converted to a success.
3. **No silent paid calls.** Any capability that costs money or needs a paid key is DISABLED by
   default, guarded behind an explicit feature flag, and raises a clear error if invoked while off.
   It is never called implicitly.
4. **Polite + legal.** Respect robots.txt, low concurrency, public commercial data only.
5. **Scope discipline.** Touch only files named in the active slice. No DB schema changes until a
   slice explicitly authorizes them.

---

## In-Scope Changes (what this TASK allows)
- New adapter modules under `sale_agents` (wrapping Verdict free functions).
- Importing/vendoring `verdict/backend` as a dependency path.
- New CLI subcommand(s) for free search/enrichment.
- New tests (offline, mocked).
- New docs: `AUDIT.md`, `CAPABILITIES.md`.
- Adding dependencies already used by Verdict (`dnspython`, `requests`; `beautifulsoup4` if needed).

## Out of Scope (do NOT touch without a new slice)
- Any outbound/pitching code (`send_pitches.py`, `outreach_pack.py`, `media_pitch.py`, `campaign.py`).
- DB schema/contracts (unless a later slice names them).
- Redis reconnect work (that was the prior task; leave it as-is).
- Any live paid API call.

---

## Slices (do one at a time; each ends with its Done-when)

### Slice 0 — Read-only audit (NO code change)
- Inventory every module in `verdict/backend/engine` and `verdict/backend/research`.
- For each public function, record: what it does, its external calls (DNS / HTTP host / SMTP /
  search engine), and its dependencies.
- Inventory `sale_agents`' existing CLI command structure + how it currently returns results
  (so adapters match that interface).
- **Output:** `AUDIT.md`. **Done when:** every Verdict function + every external call is listed; no code changed.

### Slice 1 — Free vs Paid capability matrix (NO code change)
- From Slice 0, classify each capability: **FREE** / **PAID** / **RISKY** (ToS or IP-reputation risk).
  - Known FREE: `domain_audit.audit_domain` (DNS/SPF/DMARC/DKIM/MX), `verify.classify_domain` +
    `soft_signals.microsoft365` (M365 HTTPS), `contact_audit.extract_contacts`,
    `find_founders.confirm_founder`, `exec_contacts.audit`.
  - Flag **RISKY**: `discovery._bing` (Bing search — ToS/possibly paid API), raw SMTP `_rcpt`
    probing on port 25 (IP-blacklist risk; cloud hosts block it).
- **Output:** `CAPABILITIES.md` with a FREE / PAID / RISKY table + a one-line "how to enable" note
  for each paid/risky item (flag name, what it would cost). **Done when:** every capability is classified.

### Slice 2 — Adapter layer (free functions only)
- Create `sale_agents/adapters/verdict_adapter.py` (or match existing adapter convention from Slice 0).
- Wrap ONLY FREE functions. Each adapter returns a uniform result:
  `{ value, source_url, fetched_at, status, failure_reason }`.
- RISKY/PAID functions get a stub that raises `CapabilityDisabled(<flag>)` unless the flag is on.
- **Done when:** adapters import cleanly and each free function is reachable through one uniform interface.

### Slice 3 — One bounded free enrichment slice in the CLI
- Wire a single command, e.g. `sale_agents enrich --domain <d>`, that runs: domain audit →
  contact extraction → M365-verified decision-maker → returns results with provenance.
- No batch, no DB write yet — stdout/JSON only.
- **Done when:** `enrich --domain <a-real-domain>` prints verified contacts + a decision-maker (or a
  clear "none found" + reason), each with `source_url` + `fetched_at`.

### Slice 4 — Offline mocked tests
- Mock all network (DNS/HTTP/M365) so tests run with no live calls.
- Cover: a clean domain, a no-contacts domain, a failed-fetch case, a disabled-paid-capability case.
- **Done when:** `pytest` passes offline; the disabled-paid test asserts a raised error, not a silent skip.

### Slice 5 — Paid capability documentation + guards
- In `CAPABILITIES.md`, for each PAID/RISKY item: exact flag, provider, rough cost, and the explicit
  opt-in step. Confirm every one is default-OFF and raises when invoked while off.
- **Done when:** no paid/risky path can run without an explicit flag, and all are documented.

### Slice 6 — Full verification + diff review
- Run the CLI end-to-end on 2–3 real domains; review the diff; confirm no outbound code, no DB
  change, no silent paid call crept in.
- **Done when:** diff is clean against scope; all prior Done-when still hold.

---

## First action
Start **Slice 0 only**. Produce `AUDIT.md`. Change no code. Report findings, then stop for review
before Slice 1.
