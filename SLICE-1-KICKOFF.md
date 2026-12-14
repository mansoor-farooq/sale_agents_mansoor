# Slice 1 Kickoff — FREE / PAID / RISKY Capability Matrix

> **Context:** Slice 0 AUDIT.md is complete. You now know every Verdict function,
> its external calls, and the sale_agents existing conventions. This slice classifies
> each capability and writes `CAPABILITIES.md`. **No code changes.**

---

## What to do

Read AUDIT.md fully. For every public function in Verdict's `engine/` and `research/`,
classify it into one of three categories:

### Classification rules

**FREE** — Safe to call with zero API keys, zero cost, zero ToS/reputation risk:
- Pure DNS lookups via dnspython (8.8.8.8 / 1.1.1.1)
- Pure local/deterministic logic (string parsing, regex, pattern generation)
- HTTPS to `login.microsoftonline.com` (M365 GetCredentialType — no key needed)
- HTTPS to `www.gravatar.com` (public avatar check — no key needed)
- HTTPS to the target company's own website (crawling their /about, /team, /contact etc.)

**RISKY** — Free in monetary cost but carries ToS violation, IP reputation, or
cloud-blocking risk. Must be **disabled by default** and gated behind an explicit flag:
- `_bing()` and any caller — Bing HTML scraping violates Bing ToS
- Any function that opens SMTP on port 25 (`_rcpt`, `_probe_multi`, `_test_egress`,
  `_probe_port` on 587, `probe()`, `verify()` when egress is open)
- `classify_domain()` — its catch-all detection internally probes a random mailbox
  via SMTP. The MX-resolve and consumer/enterprise/disposable classification parts
  are free, but the catch-all probe is RISKY. Mark the function as **MIXED** and note
  which sub-path is free vs risky.

**PAID** — Requires an API key or paid account:
- `send_resend()` — Resend API key required
- Any future Hunter/Apollo/ZeroBounce integration
- Supabase (if used for data persistence beyond local)

**DROP** — Out of scope entirely (outbound messaging):
- `send_pitches.py`, `outreach_pack.py`, `media_pitch.py`, `campaign.py`, `build_drafts.py`
- Do not classify these in the matrix — just list them as "OUT OF SCOPE / DROP" at the bottom.

---

## Output format

Write `E:\sale_agents\CAPABILITIES.md` with this structure:

```markdown
# Verdict Capabilities Matrix

> Generated from Slice 0 AUDIT.md. Each capability is classified for integration
> into sale_agents under free-first, evidence-safe rules.

## Summary

- **X** capabilities are FREE and can be integrated immediately
- **Y** capabilities are RISKY (gated by default, explicit flag to enable)
- **Z** capabilities are PAID (disabled, require API key/account)
- **W** modules are DROP (outbound messaging, out of scope)

## FREE Capabilities

| Function | Module | What it does | External calls | sale_agents integration notes |
|----------|--------|-------------|----------------|------------------------------|
| `audit_domain()` | `engine/domain_audit.py` | DNS audit: SPF/DMARC/DKIM/MX/MTA-STS | DNS only (dnspython) | Direct fit. Maps to ProvenanceRecord cleanly. |
| ... | ... | ... | ... | ... |

## RISKY Capabilities (disabled by default)

| Function | Module | Risk | Flag to enable | What happens if called while disabled |
|----------|--------|------|----------------|---------------------------------------|
| `_bing()` | `engine/discovery.py` | Bing ToS/scraping | `ENABLE_BING_SEARCH` | Raises `CapabilityDisabled` |
| ... | ... | ... | ... | ... |

## MIXED Capabilities (partly free, partly risky)

| Function | Module | Free sub-path | Risky sub-path | Integration approach |
|----------|--------|---------------|----------------|---------------------|
| `classify_domain()` | `engine/verify.py` | MX resolve, consumer/enterprise/disposable check | Catch-all SMTP probe | Wrap DNS-only classification; skip catch-all probe in free mode |
| `harvest()` | `engine/discovery.py` | Website path crawling | `_bing()` call | Wrap website-only portion; gate Bing behind flag |
| ... | ... | ... | ... | ... |

## PAID Capabilities (disabled, require credentials)

| Function | Module | Provider | Rough cost | How to enable |
|----------|--------|----------|-----------|---------------|
| `send_resend()` | `research/send_pitches.py` | Resend | ~$0.50/1000 emails | Set `RESEND_API_KEY` env var |
| ... | ... | ... | ... | ... |

## DROP — Out of Scope (outbound messaging)

- `research/send_pitches.py` — email sending via SMTP/Resend
- `research/outreach_pack.py` — outbound finding packs
- `research/media_pitch.py` — media pitch generation
- `research/campaign.py` — campaign orchestration
- `research/build_drafts.py` — outbound draft building

These modules are excluded from integration entirely.

## Architecture Notes for Slice 2 (adapter design)

1. **sale_agents is a FastAPI service, not a CLI.** The adapter should expose
   capabilities as a source class following the existing `BaseSource` convention,
   or as an internal endpoint, not as an argparse command.

2. **Provenance must use existing `ProvenanceRecord` shape:**
   `source`, `status`, `source_url`, `retrieved_at`, `error` — not a new shape.

3. **`FREE_ONLY_LOCKDOWN = True` is already enforced** in `provider_policy.py`.
   The Verdict adapter must register with the provider ledger and respect this policy.

4. **HTTP convention is `httpx`, not `requests`.** If the adapter calls Verdict
   functions that use `requests` internally, that's acceptable (Verdict is a
   vendored dependency), but any new HTTP calls in the adapter itself should use `httpx`.

5. **`classify_domain()` needs a DNS-only wrapper** that returns
   consumer/enterprise/disposable/unknown without triggering the catch-all SMTP probe.
   This can check MX → match against CONSUMER_PROVIDERS and ENTERPRISE_GATES → done.
```

---

## Important details to get right

1. **`classify_domain()` is MIXED, not FREE.** The audit found it probes a random
   mailbox via SMTP to detect catch-all. In the matrix, show exactly which internal
   call path is free (MX + provider list matching) and which is risky (random-mailbox SMTP).

2. **`find_people.find_for_domain()` is RISKY as a whole** even though individual pieces
   (name extraction, pattern generation) are free. Mark it RISKY because it calls both
   `harvest()` (Bing) and `verify()` (SMTP). Note which sub-pieces could be extracted
   as free in a future slice.

3. **`contact_audit.audit_domain()` is RISKY** because it calls `probe()` which calls
   `verify()`. But `extract_contacts()`, `fetch()`, `strip_tags()`, `find_policy_urls()`,
   and `read_security_txt()` are individually FREE.

4. **Include the "Architecture Notes for Slice 2" section** at the bottom. This
   captures the key sale_agents conventions the adapter must follow, based on what
   AUDIT.md revealed. This is critical context for Slice 2.

5. **`dmarc_survey.run()` default workers=16** exceeds our max-2-concurrent rule.
   Note this in the matrix — if this function is ever used, concurrency must be capped.

---

## Rules reminder

- **Change no code.** This slice produces `CAPABILITIES.md` only.
- **Do not start Slice 2.** Stop after writing CAPABILITIES.md and report.
- **Do not call any network endpoint, API, or website.**
- **Do not modify AUDIT.md, TASK.md, or any existing file.**

---

## Done when

Every Verdict `engine/` and `research/` public function is classified as FREE, RISKY,
MIXED, PAID, or DROP. The matrix includes integration notes referencing sale_agents'
existing conventions (ProvenanceRecord, BaseSource, provider_policy, httpx). Stop and
report findings.
