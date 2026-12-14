# Slice 2 Kickoff — VerdictSource Adapter Layer

> **Context:** Slice 0 (`AUDIT.md`) and Slice 1 (`CAPABILITIES.md`) are complete.
> You know every Verdict function, its classification (FREE/RISKY/MIXED/DROP),
> and the sale_agents conventions. This slice creates the adapter. **Code changes allowed.**

---

## What to build

Create **one new file**: `apps/agent/sources/verdict_source.py`

This file implements `VerdictSource`, a new source adapter following the existing
`BaseSource` convention in `apps/agent/sources/base.py`. It wraps ONLY the FREE
sub-paths of Verdict functions. RISKY/PAID paths raise `CapabilityDisabled`.

---

## VerdictSource class design

```python
from apps.agent.sources.base import BaseSource
from apps.agent.models import RawCompany, EnrichedCompany, BusinessSignal, ProvenanceRecord
from apps.agent.tools.provider_policy import FREE_ONLY_LOCKDOWN

class VerdictSource(BaseSource):
    """Wraps Verdict's free email/domain intelligence into the sale_agents source convention."""

    source_name = "verdict"

    def __init__(self, cache_manager, rate_limiter, org_context=None):
        super().__init__(cache_manager, rate_limiter, org_context)

    # ── discovery ──────────────────────────────────────────────
    async def discover(self, query: str) -> list[RawCompany]:
        """Not implemented — Verdict has no company search/discovery.
        Return empty list. Verdict is an enrichment-only source."""
        return []

    # ── enrichment ─────────────────────────────────────────────
    async def enrich(self, company: RawCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        """Run the FREE enrichment pipeline for a domain:
        1. domain_audit → DNS posture signals (SPF/DMARC/DKIM/MX/MTA-STS)
        2. precheck → email domain plausibility
        3. classify_domain_safe → DNS-only domain classification (NO catch-all SMTP)
        4. website_harvest → crawl company site for published emails (NO Bing)
        5. extract_contacts → parse observed emails from fetched pages
        6. soft_signals.gather → Gravatar + M365 HTTPS signals
        7. find_founders.confirm_founder → M365 decision-maker (HTTPS only)

        Each step produces ProvenanceRecord(s). Failures are recorded, never swallowed.
        """
        ...
```

---

## Methods to implement (all must be async, use `httpx` for any NEW http calls)

### 1. `_audit_domain(domain) → list[BusinessSignal]`
Wraps `engine.domain_audit.audit_domain()`. Returns signals for SPF, DMARC, DKIM,
MX, MTA-STS with score and grade. Each signal gets a `ProvenanceRecord`:
```python
ProvenanceRecord(
    source="verdict:domain_audit",
    status="ok",             # or "partial", "error"
    source_url=None,         # DNS has no URL
    retrieved_at=datetime.utcnow(),
    error=None               # or the error message
)
```

### 2. `_precheck(email) → BusinessSignal`
Wraps `engine.precheck.precheck()`. Returns plausibility signal (syntax, typo,
disposable, MX, role, gateway checks). Status is never "VERIFIED" — only "PLAUSIBLE"
at most.

### 3. `_classify_domain_safe(domain) → BusinessSignal`
**DNS-ONLY wrapper for `engine.verify.classify_domain()`.**

This is the critical MIXED function. You must NOT call `classify_domain()` directly
because it internally calls `_classify_domain_uncached()` which probes a random
mailbox via SMTP port 25 for catch-all detection.

Instead, re-implement the FREE sub-path only:
```python
async def _classify_domain_safe(self, domain: str) -> BusinessSignal:
    """DNS-only domain classification. No SMTP catch-all probe."""
    from engine.verify import resolve_mx, CONSUMER_PROVIDERS, ENTERPRISE_GATES, DISPOSABLE_DOMAINS

    mx_host, mx_status = resolve_mx(domain)

    if mx_status != "ok":
        # Return the DNS failure as evidence
        ...

    # Check provider lists (all local, no network)
    domain_lower = domain.lower()
    if domain_lower in DISPOSABLE_DOMAINS:
        classification = "disposable"
    elif domain_lower in CONSUMER_PROVIDERS:
        classification = "consumer"
    elif any(gate in (mx_host or "").lower() for gate in ENTERPRISE_GATES):
        classification = "enterprise_gateway"
    else:
        classification = "business"  # unknown business domain

    # NOTE: catch_all field is UNKNOWN — we deliberately skip the SMTP probe
    return BusinessSignal(
        signal_type="domain_classification",
        value=classification,
        details={"mx_host": mx_host, "mx_status": mx_status, "catch_all": "unknown"},
        provenance=ProvenanceRecord(
            source="verdict:classify_domain_safe",
            status="ok",
            source_url=None,
            retrieved_at=datetime.utcnow(),
            error=None
        )
    )
```

### 4. `_website_harvest(domain) → list[BusinessSignal]`
Wraps the FREE sub-path of `engine.discovery.harvest()` — website path crawling ONLY.

**You MUST NOT call `harvest()` directly** because it calls `_bing()` at the end.

Instead, re-implement only the website crawling portion:
- Iterate over `discovery.PATHS` (/, /team, /about, /contact, etc.)
- Fetch `https://{domain}{path}` and `https://www.{domain}{path}`
- Extract emails matching the domain with `discovery.EMAIL_RE`
- Skip the `_bing()` call entirely

Use `httpx` (not `urllib.request` like Verdict does) for the HTTP calls.
Respect `CrawlPolicy`, robots.txt, max 2 concurrent requests, 300ms delay between.
Each fetched URL becomes a `ProvenanceRecord.source_url`.

If `FREE_ONLY_LOCKDOWN` is False AND `ENABLE_BING_SEARCH` flag is True,
then optionally call `_bing()`. Otherwise raise `CapabilityDisabled("ENABLE_BING_SEARCH")`
if Bing is explicitly requested.

### 5. `_extract_contacts(html, url, domain) → list[BusinessSignal]`
Wraps `research.contact_audit.extract_contacts()` and `strip_tags()`.
Pure parsing, no network. Each extracted email is a signal with the page URL as provenance.

### 6. `_soft_signals(email) → list[BusinessSignal]`
Wraps `engine.soft_signals.gather()` which calls:
- `gravatar(email)` → HTTPS to gravatar.com (FREE, no key)
- `microsoft365(email)` → HTTPS to login.microsoftonline.com (FREE, no key)

Both are positive-only signals. `real` = positive evidence, `none` ≠ invalidity.
Preserve the attempted/no-signal outcome.

### 7. `_confirm_founder(domain) → BusinessSignal | None`
Wraps `research.find_founders.confirm_founder()`.
Pipeline: `candidate_names()` (website scrape) → `patterns()` (local) → M365 HTTPS verify.
Works only for M365 domains (~1 in 10). No SMTP fallback.

**Critical:** The return value from Verdict lacks `source_url` and `fetched_at`.
The adapter MUST add these:
```python
ProvenanceRecord(
    source="verdict:find_founders",
    status="confirmed",
    source_url=f"https://login.microsoftonline.com (M365 GetCredentialType)",
    retrieved_at=datetime.utcnow(),
    error=None
)
```

### 8. RISKY stubs

For every RISKY capability, add a stub method that checks the flag and raises:
```python
from apps.agent.exceptions import CapabilityDisabled  # or wherever it lives

async def _verify_smtp(self, email: str):
    """Full SMTP verification — RISKY, disabled by default."""
    if FREE_ONLY_LOCKDOWN or not self._flag_enabled("ENABLE_SMTP_PROBE"):
        raise CapabilityDisabled("ENABLE_SMTP_PROBE")
    # Actual implementation deferred to a future explicitly-approved slice

async def _bing_search(self, query: str):
    """Bing HTML scraping — RISKY, disabled by default."""
    if FREE_ONLY_LOCKDOWN or not self._flag_enabled("ENABLE_BING_SEARCH"):
        raise CapabilityDisabled("ENABLE_BING_SEARCH")
```

---

## Key rules for this slice

1. **Follow `BaseSource` exactly.** `discover()` returns `list[RawCompany]`, `enrich()`
   returns `(EnrichedCompany, list[BusinessSignal])`. Inject `CacheManager` and
   `RateLimiter` via constructor.

2. **Use `ProvenanceRecord` for every result.** Fields: `source`, `status`, `source_url`,
   `retrieved_at`, `error`. Optional: `parser_version`, `source_record_date`, `license_note`.
   Do NOT invent `{value, source_url, fetched_at, status, failure_reason}`.

3. **Respect `FREE_ONLY_LOCKDOWN`.** Import from `apps.agent.tools.provider_policy`.
   When True (default), all RISKY/PAID paths must raise `CapabilityDisabled`.

4. **HTTP is `httpx`.** Any new HTTP calls in the adapter use `httpx.AsyncClient`.
   Verdict's internal `requests`/`urllib.request` calls are acceptable as vendored code,
   but adapter-level code uses `httpx`.

5. **No `classify_domain()` direct call.** Re-implement the DNS-only sub-path.
   The random-mailbox catch-all probe must NEVER execute under free mode.

6. **No `harvest()` direct call.** Re-implement website-only crawling. The `_bing()`
   call must NEVER execute unless explicitly gated.

7. **No `verify()` direct call.** This is the full SMTP verifier. Stub it behind
   `ENABLE_SMTP_PROBE`.

8. **Concurrency: max 2 concurrent requests.** Use the existing `RateLimiter`.
   Verdict's defaults (workers=8, workers=16) are TOO HIGH. Cap everything.

9. **Failures are visible.** DNS timeout → `ProvenanceRecord(status="error", error="DNS timeout")`.
   Website fetch blocked → `ProvenanceRecord(status="error", error="HTTP 403")`.
   M365 unavailable → `ProvenanceRecord(status="unavailable")`, NOT a negative result.

10. **No DB schema changes.** No new models, no migrations. Just the source adapter file.

---

## File structure after this slice

```
apps/agent/sources/
├── base.py              # existing BaseSource
├── ...                  # existing sources
└── verdict_source.py    # NEW — this slice
```

One file only. No other files created or modified.

---

## What NOT to do

- Do NOT import or reference any DROP module (send_pitches, outreach_pack, etc.)
- Do NOT create a CLI command or endpoint (that's Slice 3)
- Do NOT write tests (that's Slice 4)
- Do NOT modify AUDIT.md, CAPABILITIES.md, TASK.md
- Do NOT add dependencies to requirements.txt (Verdict is vendored as a path dependency)
- Do NOT create a new exceptions module if `CapabilityDisabled` already exists
- Do NOT use `requests` or `urllib` for new HTTP calls — use `httpx`
- Do NOT call `classify_domain()`, `harvest()`, or `verify()` directly

---

## Done when

- `verdict_source.py` exists and imports cleanly (`python -c "from apps.agent.sources.verdict_source import VerdictSource"`)
- `VerdictSource` follows `BaseSource` interface (`discover()`, `enrich()`)
- All 7 FREE methods implemented with `ProvenanceRecord` output
- `_classify_domain_safe` does DNS-only classification (no SMTP)
- `_website_harvest` does website-only crawling (no Bing)
- RISKY stubs raise `CapabilityDisabled` with the correct flag name
- `FREE_ONLY_LOCKDOWN` is imported and respected
- No new HTTP client besides `httpx` introduced
- No other files modified

Stop after `verdict_source.py`. Do not start Slice 3.
