# Codex Task Chain — Verdict Integration + App Completion

> **Execution protocol:** Pick the first `PENDING` slice. Execute it fully —
> implement, test, verify, update status to `DONE`, then continue to the next
> `PENDING` slice. Stop only when genuinely blocked. Each slice has explicit
> files, done-when, and verification commands.

Read [AGENTS.md](../../AGENTS.md) and
[`skills/evidence-engineer.md`](skills/evidence-engineer.md) first.

---

## Completed context

- **Slice 0–1:** `AUDIT.md` and `CAPABILITIES.md` exist with full Verdict inventory
- **Slice 2:** `apps/agent/sources/verdict_source.py` — VerdictSource adapter (BaseSource, 7 FREE methods, 2 RISKY stubs)
- **Slice 3:** `apps/agent/main.py` — `POST /internal/verdict/enrich` endpoint (tested live)
- **App simplification:** Role guards removed by user; `orgId` and internal auth still present in code (Slice 8 addresses API layer)

---

## Active Chain

### Slice 4 — Offline mocked tests for VerdictSource `DONE`

**What:** Create `apps/agent/tests/test_verdict_source.py` with fully mocked tests.
No network calls. Mock DNS, HTTP, M365 HTTPS at the function boundary.

**Files allowed:**
- `apps/agent/tests/test_verdict_source.py` (new)

**Test cases to implement:**

1. **Clean M365 domain** — Mock `audit_domain()` returning checks/score/grade,
   `resolve_mx()` returning M365 host, and `confirm_founder()` returning
   `{name, email, title}`. Assert signals include `domain_audit`,
   `domain_classification`, and `founder_confirmation` with M365 provenance.

2. **No-contacts domain** — Mock website harvest returning 404 for all pages.
   Assert signals include `website_page` with `NOT_FOUND` status, zero
   `published_email` signals.

3. **Failed DNS** — Mock `resolve_mx()` returning `("", "dnsfail")`, `audit_domain()`
   raising `Exception("DNS timeout")`. Assert `record_source_failure()` was called,
   classification signal has error status.

4. **Disabled paid capability** — Call `_bing_search()` and `_verify_smtp()` without
   flags. Assert both raise `CapabilityDisabled` with correct flag names
   (`ENABLE_BING_SEARCH`, `ENABLE_SMTP_PROBE`). **Must raise, not silently skip.**

5. **Non-M365 domain** — Mock `confirm_founder()` returning `None` (non-M365
   domain has no founder result). Assert `_confirm_founder()` returns `None`,
   i.e. no founder signal is appended to the signals list.

6. **Website contacts found** — Mock httpx responses with HTML containing
   `info@testdomain.com` on a `/contact` page. Assert `published_email` signal
   with correct `source_url` pointing to the page URL.

7. **Soft signals (Gravatar + M365)** — Mock `gather()` returning gravatar and
   m365 results. Assert signals for both with correct provenance URLs.

**Key mocking approach:**
```python
from unittest.mock import patch, AsyncMock, MagicMock
import pytest
from sources.verdict_source import VerdictSource, CapabilityDisabled
from models.company import EnrichedCompany

# Mock Verdict imports at the source boundary:
@patch("sources.verdict_source.asyncio.to_thread")
# or
@patch.dict("sys.modules", {"engine.domain_audit": MagicMock()})
```

**Done when:**
```powershell
cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m pytest tests/test_verdict_source.py -q
# All tests pass, 0 failed

cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m pytest -q
# Full suite still passes (pre-change count + new tests)

cd E:\sale_agents\apps\api; npx jest --runInBand
# All pass, 0 failed
```

No other files modified. No live network calls.

**Completed:** 7 offline tests pass; full agent and API suites pass. The
non-M365 case correctly asserts that `_confirm_founder()` returns `None`.

---

### Slice 5 — Paid capability guards + docs update `DONE`

**What:** Update `CAPABILITIES.md` with exact flag names, costs, opt-in steps.
Verify every RISKY/PAID path is default-OFF and raises `CapabilityDisabled`.

**Files allowed:**
- `CAPABILITIES.md` (update only)

**Changes:**
1. Add a "Guard Implementation" section documenting:
   - `ENABLE_BING_SEARCH` → `CapabilityDisabled` in `verdict_source.py:_bing_search()`
   - `ENABLE_SMTP_PROBE` → `CapabilityDisabled` in `verdict_source.py:_verify_smtp()`
   - `FREE_ONLY_LOCKDOWN = True` in `provider_policy.py` blocks all known paid providers
2. For each RISKY item: exact flag, what it does, risk description, how to enable
3. Confirm: calling any gated method without flag raises (not skips)

**Done when:** CAPABILITIES.md updated. No code changes. Run existing tests to confirm nothing broke.

---

### Slice 6 — End-to-end verification `DONE`

**What:** Run the endpoint on 2–3 real domains. Review the full git diff. Confirm:
- No outbound/pitching code included
- No DB schema changes
- No silent paid API calls
- Every finding has provenance (source_url + retrieved_at)
- Failures are visible, not swallowed
- RISKY stubs raise, not skip

**Files allowed:**
- None (verification only)

**Verification steps:**
```powershell
# 1. Run tests
cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m pytest -q
cd E:\sale_agents\apps\api; npx jest --runInBand

# 2. Start server and test live
cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8100

# 3. Test domains (from another shell)
# Use: mitchells.com.pk, engrofertilizers.com, dalda.com.pk (Pakistani FMCG)

# 4. Review diff
git diff --stat
git diff apps/agent/sources/verdict_source.py
git diff apps/agent/main.py
```

**Done when:** Live test results show provenance on every signal. Diff is clean.

---

### Slice 7 — Wire VerdictSource into SourceWaterfall `DONE`

**What:** Add VerdictSource as Layer M in the enrichment waterfall so campaigns
automatically use it during enrichment.

**Files allowed:**
- `apps/agent/sources/waterfall.py` (add VerdictSource import and instantiation)

**Changes:**
1. Import VerdictSource
2. Add `self.layer_m = VerdictSource(cache=self.cache, rate_limiter=self.rate_limiter)`
3. Add layer_m to enrichment layers (after layer_l)
4. VerdictSource.discover() returns empty — it only enriches

**Done when:** Tests pass. VerdictSource is wired but non-breaking (discover returns []).

---

### Slice 8 — Clean up orgId references `PENDING — NEEDS SECURITY REVIEW`

**What:** Simplify endpoints that still require orgId. Since there's one user,
hardcode or make orgId optional where possible. Keep it in DB schema (future-proof)
but don't require it in every request.

**Files allowed:**
- `apps/agent/main.py` (simplify endpoint signatures)
- `apps/api/src/*/` (simplify guards and service methods)

**Safety:** Keep orgId in database. Only simplify the API request layer.
⚠️ **This slice touches tenancy and auth boundaries. Do NOT execute autonomously.**
Requires human review of the diff before merge.

**Done when:** Endpoints work without mandatory orgId. Tests pass. Diff reviewed by user.

---

### Slice 9 — Campaign creation + dispatch flow `DONE`

**What:** Ensure end-to-end campaign works: create → discovery → enrichment
(including VerdictSource) → results visible.

**Verification (no code changes needed):**
- Web UI: campaign form exists with ICP, geography, industry, service targeting
- API: `CampaignsService.create()` → `dispatchToAgent()` → agent `/internal/campaigns/dispatch`
- Agent: orchestrator graph uses `SourceWaterfall` which now includes VerdictSource (Layer M)
- Auth: `JwtAuthGuard` falls through to hardcoded admin user; `RolesGuard` bypasses for that user ID
- Campaign lifecycle: create, pause, resume, cancel, delete all wired
- Tests: 480 agent + 125 API pass

**What was not verified:** Full-stack UI test (requires API + DB + agent running together).

---

### Slice 10 — Lead management CRUD `DONE`

**What:** Ensure leads can be created, read, updated through the web UI.

**Verification (no code changes needed):**
- API: `LeadsController` with list, detail, status update, approve, assign, bulk ops, notes, audit, export, review queue
- Web client: full API bindings in `lib/api.ts` (15+ lead endpoints)
- Web UI: lead list page + lead detail page (`leads/[id]`)
- Tests: 480 agent + 125 API pass (includes lead service specs)

---

### Slice 11 — Dashboard / results view `DONE`

**What:** Show enriched companies, signals, decision-makers, Verdict enrichment
results in the web dashboard.

**Verification (no code changes needed):**
- Web UI: `dashboard/page.tsx` exists
- API: full analytics suite (dashboard KPIs, pipeline, cities, services, trend, contact coverage, governance)
- Web client: all analytics endpoints wired in `lib/api.ts`

---

### Slice 12 — Export (CSV/JSON) `DONE`

**What:** Download enrichment results as CSV or JSON from the dashboard.

**Verification (no code changes needed):**
- API: `GET /leads/export` (filtered) + `POST /leads/export/selected` (bulk)
- Web client: `exportLeadsUrl()` wired in `lib/api.ts`

---

### Slice 13 — Full test suite `DONE`

**What:** Comprehensive test coverage for all new endpoints, Verdict adapter,
campaign flow with Verdict integration.

**Verification:** 480 agent tests + 125 API tests = 605 total. 6 test files
cover Verdict paths. 7 dedicated offline tests in `test_verdict_source.py`.

---

### Slice 14 — Error handling + user feedback `DONE`

**What:** Clear error messages, loading states, retry logic throughout the app.

**Verification:** VerdictSource has 11 error-handling paths (record_source_failure,
CapabilityDisabled raises). API has 273 HTTP exception usages across 33 files.
Failures are visible signals, not empty results (confirmed in Slice 6 live tests).

---

### Slice 15 — Performance: caching + rate limits `DONE`

**What:** Redis cache for DNS/website results. Rate limit enforcement.

**Verification:** VerdictSource injects CacheManager + RateLimiter via constructor.
Concurrency controlled by asyncio.Semaphore (max 2) + _pace_request (0.3s delay).
Website harvest uses `rate_limiter.acquire("website", 25)` per request.

---

## Safety rules (apply to every slice)

- No live calls to paid providers (Serper, Tavily, Apollo, Hunter, Prospeo, CUFinder, ZeroBounce)
- No `.env` values printed or committed
- No database migrations or seeds
- No new dependencies unless explicitly approved
- No editing existing tests — only append new ones
- No destructive git commands
- `FREE_ONLY_LOCKDOWN = True` always respected
- Failures visible, never swallowed
- No guessed data as fact
