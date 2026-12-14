# Codex Implementation Prompt — Verdict → sale_agents Integration

> **Copy this entire prompt into Codex.** It contains everything Codex needs to integrate
> Verdict's free Python capabilities into your sale_agents CLI agent.

---

## Context & Goal

You are integrating the useful **free** Python code from an open-source repo called
**Verdict** (`E:\mysales\verdict\backend`) into an existing CLI agent project called
**sale_agents** (`E:\sale_agents`).

**What Verdict is:** An open-source Apollo.io alternative (MIT license, Python FastAPI
backend) that verifies email mailboxes, audits domain DNS posture, discovers decision-makers
from company websites, and confirms email patterns via Microsoft 365's GetCredentialType
HTTPS endpoint — all without needing SMTP port 25.

**What sale_agents is:** Your existing CLI agent for sales lead operations.

**The goal:** Expose Verdict's free company-search / domain-audit / email + decision-maker
discovery through sale_agents' CLI, so a sales rep can discover and verify leads with full
provenance — **without** any outbound messaging and **without** any silent paid API calls.

---

## Non-negotiable Rules (apply to EVERY file you touch)

1. **No guessed data as fact.** A pattern-guessed email/person is surfaced ONLY if verified
   (e.g. M365 `GetCredentialType` HTTPS check) and clearly labeled `Verified (Pattern)`.
   Otherwise it is **dropped**, not shown as a guess.

2. **Provenance always.** Every contact/finding carries `source_url` + `fetched_at`.
   Failures are returned and **visible** — never swallowed or silently converted to success.

3. **No silent paid calls.** Any capability that costs money or needs a paid key is
   **DISABLED by default**, guarded behind an explicit feature flag, and **raises a clear
   error** (`CapabilityDisabled`) if invoked while off. It is never called implicitly.

4. **Polite + legal.** Respect `robots.txt`, low concurrency (max 2 concurrent requests),
   public commercial data only.

5. **Scope discipline.** Touch only files named in the active slice. No DB schema changes
   until a slice explicitly authorizes them.

---

## Verdict Backend Structure (what you're borrowing from)

```
E:\mysales\verdict\backend\
├── engine/
│   ├── verify.py          # Email verification: classify_domain(), resolve_mx(),
│   │                      # resolve_unknown(), egress_smtp_open()
│   │                      # Contains: CONSUMER_PROVIDERS, ENTERPRISE_GATES,
│   │                      # DISPOSABLE_DOMAINS, ROLE_LOCALS sets
│   ├── soft_signals.py    # M365 verification WITHOUT port-25:
│   │                      # is_microsoft365(), _m365_exists(), microsoft365(), gather()
│   │                      # Also: Gravatar check (positive-only signal)
│   ├── domain_audit.py    # DNS-only domain audit: audit_domain()
│   │                      # Checks: SPF, DMARC, DKIM (35 selectors), MX, MTA-STS
│   │                      # Uses: dns.resolver (dnspython) — 100% free, no API key
│   ├── precheck.py        # DNS-tier verification (no SMTP needed):
│   │                      # malformed addresses, non-resolving domains, null MX,
│   │                      # disposable/burner domains, typo detection
│   ├── discovery.py       # ⚠️ RISKY: Email harvesting via website crawl + Bing search
│   │                      # harvest() = website crawl (FREE paths like /team, /about)
│   │                      # _bing() = Bing scraping (RISKY — ToS violation risk)
│   ├── probe_queue.py     # Queue management for batch probing
│   └── mcp_server.py      # MCP server interface (not needed for CLI integration)
│
├── research/
│   ├── find_founders.py   # Decision-maker discovery:
│   │                      # candidate_names() — scrape /about, /team pages for names+titles
│   │                      # patterns() — generate email patterns from name
│   │                      # confirm_founder() — verify via M365 GetCredentialType HTTPS
│   │                      # Works ~1-in-10 domains (M365 tenants only), but when it works
│   │                      # the contact is GENUINELY VERIFIED, not guessed
│   ├── exec_contacts.py   # Executive contact discovery from IR/press/governance pages:
│   │                      # exec_urls() — find executive listing pages
│   │                      # audit() — extract and verify executive contacts
│   ├── contact_audit.py   # Contact address audit from published pages:
│   │                      # extract_contacts() — scrape privacy/legal/security.txt
│   │                      # fetch() — HTTP fetcher with headers
│   │                      # strip_tags() — HTML tag removal
│   │                      # probe() — ⚠️ RISKY: uses SMTP port-25 probing
│   ├── find_people.py     # People search (inspect before using — may use external APIs)
│   ├── verify_findings.py # Verification helpers
│   ├── dmarc_survey.py    # DMARC survey across domains
│   │
│   │  ── DROP these (outbound messaging — out of scope): ──
│   ├── send_pitches.py    # ❌ DROP
│   ├── outreach_pack.py   # ❌ DROP
│   ├── media_pitch.py     # ❌ DROP
│   ├── campaign.py        # ❌ DROP
│   └── build_drafts.py    # ❌ DROP
│
├── main.py                # FastAPI app entry (reference for route structure)
└── worker.py              # Background worker (reference only)
```

---

## FREE vs PAID vs RISKY Classification

### ✅ FREE (safe to use, no API key needed)
| Function | Module | What it does |
|----------|--------|-------------|
| `audit_domain()` | `engine/domain_audit.py` | DNS audit: SPF/DMARC/DKIM/MX/MTA-STS via dnspython |
| `classify_domain()` | `engine/verify.py` | Classify domain type (consumer/enterprise/disposable) |
| `resolve_mx()` | `engine/verify.py` | Resolve MX records for a domain |
| `is_microsoft365()` | `engine/soft_signals.py` | Check if domain uses M365 (MX lookup) |
| `_m365_exists()` | `engine/soft_signals.py` | M365 GetCredentialType HTTPS mailbox check |
| `microsoft365()` | `engine/soft_signals.py` | Full M365 verification flow with catch-all detection |
| `gather()` | `engine/soft_signals.py` | Aggregate soft signals (Gravatar + M365) |
| `candidate_names()` | `research/find_founders.py` | Scrape names+titles from /about, /team pages |
| `patterns()` | `research/find_founders.py` | Generate email pattern guesses from a name |
| `confirm_founder()` | `research/find_founders.py` | Verify guessed email via M365 HTTPS (not SMTP) |
| `extract_contacts()` | `research/contact_audit.py` | Scrape published contacts from website |
| `fetch()` | `research/contact_audit.py` | HTTP page fetcher |
| `strip_tags()` | `research/contact_audit.py` | HTML to text |
| `exec_urls()` | `research/exec_contacts.py` | Find executive listing pages |
| Website paths in `harvest()` | `engine/discovery.py` | Crawl /team, /about, /contact etc. (the website part only) |
| DNS precheck functions | `engine/precheck.py` | Malformed/non-resolving/disposable detection |

### ⚠️ RISKY (free in cost, but ToS/reputation risk — GATED by default)
| Function | Module | Risk |
|----------|--------|------|
| `_bing()` | `engine/discovery.py` | Scrapes Bing search results — violates Bing ToS |
| `probe()` / SMTP `_rcpt` | `research/contact_audit.py` | Raw SMTP port-25 probing — blocked on cloud, IP blacklist risk |

### 💰 PAID (needs API key / costs money — DISABLED by default)
| Item | Notes |
|------|-------|
| Any Bing API key usage | If discovery.py ever switches to Bing API |
| Any Hunter/Apollo/Clearbit API | Not in Verdict but could be added later |
| Supabase (if used for data storage) | Free tier exists but requires account setup |

---

## Implementation Slices (do them IN ORDER)

### Slice 0 — Read-only Audit (NO code changes)

**What to do:**
1. Read every `.py` file in `E:\mysales\verdict\backend\engine\` and
   `E:\mysales\verdict\backend\research\`.
2. For each public function, document:
   - What it does (one line)
   - Every external call it makes (DNS lookup, HTTP to which host, SMTP to port 25,
     search engine scrape)
   - Its Python dependencies (`dnspython`, `requests`, etc.)
3. Read the existing `E:\sale_agents` CLI code:
   - Document its command structure (how commands are registered)
   - Document how it currently returns results (stdout? JSON? objects?)
   - Document its existing adapter/module conventions (if any)
4. Write everything to `E:\sale_agents\AUDIT.md`.

**Flag clearly in AUDIT.md:**
- `_bing()` in `discovery.py` → RISKY (Bing ToS)
- `probe()` / any raw SMTP port-25 code → RISKY (IP blacklist, cloud blocks port 25)
- Any function that calls an external API requiring a key → PAID

**Done when:** Every Verdict function + every external call is listed in AUDIT.md.
No code has been changed. No files modified. Stop and report.

---

### Slice 1 — FREE/PAID/RISKY Capability Matrix (NO code changes)

**What to do:**
1. Using AUDIT.md from Slice 0, classify each capability as FREE / PAID / RISKY.
2. Write `E:\sale_agents\CAPABILITIES.md` with:
   - A table: Function | Module | Classification | External Calls | How to Enable (for PAID/RISKY)
   - For each PAID/RISKY item: flag name, what it costs, explicit opt-in steps
   - A summary: "X functions are FREE and enabled. Y are RISKY (gated). Z are PAID (disabled)."

**Done when:** Every capability classified. No code changed. Stop and report.

---

### Slice 2 — Adapter Layer (free functions only)

**What to do:**
1. Create `E:\sale_agents\adapters\verdict_adapter.py`
   (or match whatever adapter convention you found in Slice 0).
2. Add `E:\mysales\verdict\backend` to the Python path so its modules are importable.
3. Wrap ONLY the FREE functions listed above. Each adapter method returns a **uniform result dict**:

```python
{
    "value": <the actual data>,
    "source_url": "https://...",        # WHERE the data came from
    "fetched_at": "2024-12-14T...",     # WHEN it was fetched (ISO 8601 UTC)
    "status": "ok" | "not_found" | "error" | "skipped",
    "failure_reason": None | "M365 catch-all detected" | "DNS timeout" | ...
}
```

4. For RISKY/PAID functions, create stubs that **raise** an error:

```python
class CapabilityDisabled(Exception):
    """Raised when a paid/risky capability is called without its flag enabled."""
    def __init__(self, flag_name: str):
        self.flag_name = flag_name
        super().__init__(
            f"Capability '{flag_name}' is disabled. "
            f"Set {flag_name}=true to enable (see CAPABILITIES.md for cost/risk)."
        )

# Example stub:
def bing_search(query: str, *, enable_bing: bool = False) -> dict:
    if not enable_bing:
        raise CapabilityDisabled("ENABLE_BING_SEARCH")
    # ... actual implementation
```

5. Adapter functions to implement (wrapping FREE capabilities):

```python
class VerdictAdapter:
    """Uniform interface to Verdict's free capabilities."""

    def audit_domain(self, domain: str) -> dict:
        """DNS deliverability audit: SPF, DMARC, DKIM, MX, MTA-STS."""

    def classify_domain(self, domain: str) -> dict:
        """Classify: consumer / enterprise / disposable / unknown."""

    def check_m365(self, email: str) -> dict:
        """M365 GetCredentialType HTTPS check (no port-25 needed)."""

    def extract_website_contacts(self, domain: str) -> dict:
        """Scrape published contacts from /privacy, /legal, /contact etc."""

    def find_decision_makers(self, domain: str) -> dict:
        """Find + M365-verify decision-makers from /about, /team pages.
        Returns ONLY verified contacts — unverified guesses are dropped."""

    def find_exec_contacts(self, domain: str) -> dict:
        """Find executive contacts from IR/press/governance pages."""

    def precheck_email(self, email: str) -> dict:
        """DNS-tier validation: format, domain resolution, disposable check."""

    # --- GATED (raise CapabilityDisabled unless flag is on) ---
    def bing_harvest(self, domain: str, *, enable_bing: bool = False) -> dict:
        """⚠️ RISKY: Bing search email harvesting. Disabled by default."""

    def smtp_probe(self, email: str, *, enable_smtp: bool = False) -> dict:
        """⚠️ RISKY: Raw SMTP port-25 probe. Disabled by default."""
```

**Key implementation details:**
- `find_decision_makers` calls `candidate_names()` → `patterns()` → `confirm_founder()`.
  The M365 check is the filter. If the domain is NOT on M365, return
  `{"status": "skipped", "failure_reason": "Domain not on Microsoft 365 — M365 verification unavailable"}`.
  Do NOT fall back to SMTP port-25. Do NOT return unverified guesses.
- `extract_website_contacts` uses `contact_audit.extract_contacts()` and `fetch()`.
  It crawls the domain's own pages only — no Bing, no external search.
- Every `fetched_at` is `datetime.now(timezone.utc).isoformat()`.
- Every `source_url` is the actual URL that was fetched (not the domain alone).
- Failures are `{"status": "error", "failure_reason": "..."}`, never swallowed.

**Done when:** Adapters import cleanly, free functions are reachable through the uniform
interface, RISKY/PAID stubs raise `CapabilityDisabled`. Run a quick import test.

---

### Slice 3 — One Bounded CLI Command

**What to do:**
1. Register a new CLI command: `sale_agents enrich --domain <domain>`
2. This command runs the following pipeline (in order):
   ```
   domain_audit → classify_domain → extract_website_contacts →
   find_decision_makers → format and print results
   ```
3. Output: stdout JSON with full provenance on every finding.
4. No batch mode, no DB writes, no file output — just stdout/JSON.

**Example output structure:**
```json
{
  "domain": "example.com",
  "enriched_at": "2024-12-14T10:30:00Z",
  "dns_audit": {
    "spf": {"value": "v=spf1 include:...", "status": "ok", "source_url": "dns:example.com/TXT"},
    "dmarc": {"value": "v=DMARC1; p=reject", "status": "ok", "source_url": "dns:_dmarc.example.com/TXT"},
    "dkim": {"value": "found (selector: google)", "status": "ok"},
    "mx": {"value": ["aspmx.l.google.com"], "status": "ok"}
  },
  "domain_classification": {"value": "enterprise", "status": "ok"},
  "published_contacts": [
    {
      "email": "info@example.com",
      "value": "info@example.com",
      "source_url": "https://example.com/contact",
      "fetched_at": "2024-12-14T10:30:01Z",
      "status": "ok",
      "type": "published"
    }
  ],
  "decision_makers": [
    {
      "name": "John Smith",
      "title": "CEO",
      "email": "john.smith@example.com",
      "value": "john.smith@example.com",
      "source_url": "https://example.com/about",
      "fetched_at": "2024-12-14T10:30:02Z",
      "status": "ok",
      "verification": "Verified (Pattern) — M365 GetCredentialType",
      "failure_reason": null
    }
  ],
  "warnings": [
    "SMTP port-25 probing disabled (use --enable-smtp to override)",
    "Bing search disabled (use --enable-bing to override)"
  ]
}
```

**CLI flags:**
- `--domain <d>` (required) — the domain to enrich
- `--enable-bing` (optional, default OFF) — enable Bing search harvesting
- `--enable-smtp` (optional, default OFF) — enable SMTP port-25 probing
- `--json` (optional) — force JSON output (default is human-readable)

**Done when:** `sale_agents enrich --domain <a-real-domain>` prints results with provenance.
Decision-makers show as `Verified (Pattern)` or `none found` with reason. No silent errors.

---

### Slice 4 — Offline Mocked Tests

**What to do:**
1. Create `E:\sale_agents\tests\test_verdict_adapter.py`
2. Mock ALL network calls (DNS, HTTP, M365 HTTPS) — tests run with zero live calls.
3. Test cases:
   - **Clean domain:** M365 tenant, has team page with names → returns verified decision-maker
   - **No-contacts domain:** Valid domain, no team/about page → returns `{"status": "not_found"}`
   - **Failed fetch:** HTTP timeout → returns `{"status": "error", "failure_reason": "..."}`
   - **Disabled paid capability:** Call `bing_harvest()` without flag →
     **must raise `CapabilityDisabled`, NOT silently skip**
   - **Non-M365 domain:** Domain not on M365 → decision_makers returns
     `{"status": "skipped", "failure_reason": "Domain not on Microsoft 365..."}`

**Critical test:**
```python
def test_disabled_paid_raises_not_skips():
    """A disabled paid capability MUST raise, not silently return empty."""
    adapter = VerdictAdapter()
    with pytest.raises(CapabilityDisabled) as exc:
        adapter.bing_harvest("example.com")
    assert "ENABLE_BING_SEARCH" in str(exc.value)
```

**Done when:** `pytest` passes fully offline. The disabled-paid test asserts a raised error.

---

### Slice 5 — Paid Capability Docs + Guards

**What to do:**
1. Update `CAPABILITIES.md` with final details for each PAID/RISKY item:
   - Exact flag name (e.g. `ENABLE_BING_SEARCH`, `ENABLE_SMTP_PROBE`)
   - Provider and rough cost
   - Explicit opt-in steps (CLI flag or env var)
2. Verify every PAID/RISKY path is default-OFF and raises `CapabilityDisabled` when invoked.
3. Document in CAPABILITIES.md how to enable each one and what risks are involved.

**Done when:** No paid/risky path can run without an explicit flag. All documented.

---

### Slice 6 — End-to-end Verification

**What to do:**
1. Run `sale_agents enrich --domain` on 2–3 real domains.
2. Review the full git diff — confirm:
   - No outbound/pitching code included
   - No DB schema changes
   - No silent paid API calls
   - Every finding has `source_url` + `fetched_at`
   - Failures are visible, not swallowed
3. Run `pytest` one final time.

**Done when:** Diff is clean against scope. All prior Done-when criteria still hold.

---

## Dependencies to Add

```
dnspython>=2.6
requests>=2.31
beautifulsoup4>=4.12  # if needed for HTML parsing
pytest>=8.0           # dev dependency
pytest-mock>=3.12     # dev dependency
```

## Key Architecture Decisions

1. **Adapter pattern, not copy-paste.** Verdict code stays in `E:\mysales\verdict\backend`.
   sale_agents imports from it via path addition. If Verdict is replaced later, only the
   adapter changes — not the whole agent.

2. **Uniform result shape.** Every adapter method returns `{value, source_url, fetched_at,
   status, failure_reason}`. This enforces the evidence rule in ONE place.

3. **CapabilityDisabled exception.** Paid/risky functions raise, not return empty. This
   makes it impossible to accidentally call them and think "no results found" when really
   "you didn't enable the flag."

4. **M365 as the verification backbone.** Verdict's killer feature: Microsoft 365's
   `GetCredentialType` endpoint confirms mailbox existence over HTTPS. No port-25 needed.
   Works for ~10% of domains (M365 tenants), but those confirmations are REAL, not guessed.
   For non-M365 domains, the system honestly says "cannot verify" rather than guessing.

---

## What NOT to Do

- ❌ Do NOT import or touch: `send_pitches.py`, `outreach_pack.py`, `media_pitch.py`,
  `campaign.py`, `build_drafts.py` — these are outbound messaging (out of scope).
- ❌ Do NOT call Bing search without the explicit `--enable-bing` flag.
- ❌ Do NOT attempt SMTP port-25 probing without the explicit `--enable-smtp` flag.
- ❌ Do NOT show unverified email guesses as contacts — drop them or label as "unverified."
- ❌ Do NOT swallow errors — every failure must be visible in the output.
- ❌ Do NOT make DB schema changes — stdout/JSON only for now.
- ❌ Do NOT modify the Redis reconnect code from the previous task.
- ❌ Do NOT call any external API that requires an API key.

---

## First Action

**Start with Slice 0 only.** Read the code, produce `AUDIT.md`, change nothing. Report
findings and stop. Wait for review before proceeding to Slice 1.
