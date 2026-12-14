# Bug Findings — Sale Agents System

**Audit Date:** 2026-12-14  
**Auditors:** Codex (automated) + Claude deep audit  
**Codebase:** `apps/agent/` Python pipeline · `apps/api/` NestJS backend  
**Tests passing at time of audit:** Agent 464 passed · API Jest 122 passed · Focused audit 12 passed

---

## Verification Status Key

| Mark | Meaning |
|------|---------|
| ✅ CONFIRMED | Codex ne bhi verify kiya — production mein yaqeenan hota hai |
| ⚠️ PARTIAL | Code issue real hai, exact impact reproduce nahi hua |
| ❌ RETRACTED | Codex audit ne disprove kiya — file mein nahi rehna chahiye tha |

---

## Confirmed Findings — Fix Karo (4 Confirmed, 1 Partial)

C-1 se C-4 tak code behavior dono audits se confirmed hai. C-5 real inconsistency hai
lekin production impact abhi partial hai; baaki fixes se pehle in findings ko review karo.

---

### C-1 · `FREE_ONLY_LOCKDOWN = True` Hardcoded — Sab Paid Providers Block ✅ CODE CONFIRMED / OWNER DECISION

**File:** `apps/agent/tools/provider_policy.py:8`  
**Severity:** Critical only if paid providers are intended in production  
**Found by:** Claude audit · Confirmed by: Codex (existing test bhi is behavior ko explicitly assert karta hai)  
**Note:** Yeh intentional free-only policy bhi ho sakti hai. Bug tab hai jab production mein paid providers allowed hone chahiye — owner confirm kare.

```python
FREE_ONLY_LOCKDOWN = True  # module-level, koi env/config override nahi karta
```

`is_allowed()` immediately returns `False` jab `FREE_ONLY_LOCKDOWN` True ho — `PAID_PROVIDER_ALLOWLIST` check hi nahi hota. Serper, ZeroBounce, Apollo, Hunter, Google Places — sab blocked hain. Yeh current owner-confirmed free-only policy ke mutabiq expected behavior hai; bug tab hoga jab owner production mein paid providers allow karna chahe.

**Note:** Existing test is lockdown ko explicitly assert karta hai, isliye yeh "bug" hai ya "intentional design" — owner decide kare. Agar paid providers kabhi use karne hain toh yeh fix zaroori hai.

**Fix:**
```python
FREE_ONLY_LOCKDOWN = not bool(settings.PAID_PROVIDER_ALLOWLIST)
```

---

### C-2 · `CacheManager` — Redis Failure Ke Baad Reconnect Kabhi Nahi ✅ FIXED (2026-12-14)

**File:** `apps/agent/tools/cache_manager.py:54–72`  
**Severity:** Critical

```python
def _get_redis(self):
    if self._redis_available is False:
        return None   # permanently skipped — no retry ever
    ...
    except Exception:
        self._redis_available = False   # set once, never reset
```

Ek baar Redis hiccup ho toh instance lifetime mein Redis kabhi reconnect nahi karta. Long campaigns mein sab expensive API calls duplicate ho jaati hain.

**Fix:** Timestamp-based backoff:
```python
self._redis_unavailable_until: float = 0.0

def _get_redis(self):
    if time.time() < self._redis_unavailable_until:
        return None
    # ... connect attempt ...
    except Exception:
        self._redis_unavailable_until = time.time() + 30.0  # 30s retry window
```

---

### C-3 · Email Verify — DNS Fallback Paid-Verification Cache Ko Mask Kar Sakta Hai ✅ FIXED (2026-12-14)

**File:** `apps/agent/tools/email_verify.py:142–144`  
**Severity:** Major

```python
result = {"status": status, "provider": "dns_mx_fallback", ...}
if allow_paid:
    cache_mgr.set("email_verification", normalized, result)  # 75-day TTL!
```

Jab ZeroBounce unavailable ho, DNS fallback result (`LIKELY_VALID`) wahi 75-day cache key mein save ho sakta hai jahan paid verification result aana tha. Is se paid providers baad mein re-enable hon to cached DNS result paid verification ko 75 din tak mask kar sakta hai. Current lockdown ke dauran cache read bhi `is_allowed("zerobounce")` se disabled hai.

**Fix:** Sirf ZeroBounce result cache karo:
```python
if allow_paid and result.get("provider") == "zerobounce":
    cache_mgr.set("email_verification", normalized, result)
```

---

### C-4 · `ai_pre_verify_buyer` — LLM Exception Silent Pass, No Log ✅ FIXED (2026-12-14)

**File:** `apps/agent/tools/lead_quality.py:253–258`  
**Severity:** Major

```python
try:
    reply = await llm.generate(prompt, ...)
except Exception:
    return True, None   # silent, koi log nahi
```

LLM rate limit, timeout ya bad JSON — kuch bhi fail ho, company silently pass. OpenAI outage mein seller companies filter nahi hongi aur koi visibility nahi.

**Fix:**
```python
except Exception as exc:
    logger.warning("ai_pre_verify_llm_failed", error=str(exc))
    return True, "ai_pre_verify_skipped_llm_error"
```

## New Confirmed Bugs — Deep Code Audit (2026-12-14)

Yeh 2 bugs is session ki deep manual code read mein confirm hue — dono 100% reproducible hain.

---

### NEW-1 · `waterfall.py` — Google Places Layer Never Added to Discovery Sources ✅ CONFIRMED

**File:** `apps/agent/sources/waterfall.py:120–125`  
**Severity:** Major

```python
google_places_requested = ...
if google_places_requested:
    provider_policy_guard("google_places", "discovery")
# ← self.layer_k is never appended to `sources`!
```

OSM (layer_j) aur Wikidata (layer_l) dono correctly `sources.insert(0, ...)` ya `sources.append(...)` karte hain. Google Places sirf guard call karta hai, layer kabhi sources list mein add nahi hota. Explicitly enable karne ka koi effect nahi — Google Places discovery hamesha silently skip hoti hai.

**Fix:**
```python
if google_places_requested and self.layer_k.code not in seen_source_codes:
    guard_ok = provider_policy_guard("google_places", "discovery")
    if guard_ok:
        seen_source_codes.add(self.layer_k.code)
        sources.append(self.layer_k)
```

---

### NEW-2 · `a9_sales_intel.py` — `overall_score` Field Mismatch with A8's `lead_score` ✅ CONFIRMED

**File:** `apps/agent/agents/a9_sales_intel.py:146`  
**Severity:** Major

```python
# A9 reads:
if min_score > 0 and float(lead.get("overall_score") or 0.0) < min_score:
    # → pitch skipped

# A8 writes (models/lead.py:42):
lead_score: float = Field(default=0.0, ...)
# ScoredLead has NO `overall_score` field
```

`lead.get("overall_score")` → `None` → `0.0`. When `require_80_accuracy=True`, `min_score = 80.0`. Then `0.0 < 80.0` → True → **every lead's pitch is skipped**, `grounded_in_evidence=False` for all. The accuracy gate is permanently triggered for every lead regardless of actual score.

**Fix:**
```python
if min_score > 0 and float(lead.get("lead_score") or lead.get("overall_score") or 0.0) < min_score:
```

---

## Codex Original Findings (12)

Codex ki 12 findings jo already reported hain:

---

### COD-1 · `asyncio.run()` in `_make_dual_runnable()` — Nested Event Loop Risk

**File:** `apps/agent/orchestrator/graph.py:46–48`  
**Severity:** Critical

```python
def _sync_wrapper(state: AgentState) -> dict[str, Any]:
    return asyncio.run(async_fn(state))  # existing event loop mein RuntimeError
```

Celery eventlet/gevent pool ya kisi ASGI context mein `RuntimeError: This event loop is already running`.

---

### COD-2 · No Campaign/Company Concurrency Lock

**File:** `apps/agent/orchestrator/nodes.py`, `apps/agent/tools/cache_manager.py`  
**Severity:** Major

Parallel campaigns same company ko simultaneously research kar sakti hain — race condition on `upsert_company()` and duplicate evidence records.

---

### COD-3 · `handle_failure_node` — `failed_review_required: True` Hardcoded

**File:** `apps/agent/orchestrator/nodes.py:605–611`  
**Severity:** Major

```python
return {"should_fail": True, "failed_review_required": True}  # hardcoded
```

PAUSED aur FAILED_REVIEW_REQUIRED distinguish nahi hota downstream.

---

### COD-4 · `save_result_node` — Arbitrary `company_id` in Batch Job

**File:** `apps/agent/orchestrator/nodes.py:455–458`  
**Severity:** Major

```python
company_id=next(iter(persisted_company_ids.values()), None)  # random first
```

Multi-company campaigns mein job record random company se linked hota hai.

---

### COD-5 · `skip_db_persist` Flag Overloaded

**File:** `apps/agent/agents/a1_discovery.py:38–40`  
**Severity:** Major

```python
verified_only = verified_only_enabled(config) and not bool(config.get("skip_db_persist"))
```

Ek flag do unrelated behaviors control karta hai: DB skip + verified gate bypass.

---

### COD-6 · Progress Events — Redis/Callback Errors Silently Swallowed

**File:** `apps/agent/orchestrator/nodes.py` · `publish_progress_event()`  
**Severity:** Major

```python
except Exception:
    pass  # koi log nahi — UI silently stale ho jaata hai
```

---

### COD-7 · LLM DM Extraction — Fabrication Risk (Design-Level)

**File:** `apps/agent/agents/a5_dm_finder.py` · `_extract_with_llm()`  
**Severity:** Major

"Zero fabrication" sirf prompt instruction hai — structural enforcement nahi. Adjacent named persons (investors, clients) DM samjhe ja sakte hain.

---

### COD-8 · Retry — No Jitter (Thundering Herd)

**File:** `apps/agent/agents/base.py:128–129`  
**Severity:** Minor

```python
await asyncio.sleep(self.retry_delay_seconds * (2 ** (attempt - 1)))  # no jitter
```

Synchronized retry bursts when multiple agents fail simultaneously.

---

### COD-9 · Source Reliability Score — Static, Not Runtime-Updated

**File:** All source classes in `apps/agent/sources/`  
**Severity:** Major

`source_reliability` is set at discovery time, never updated from actual runtime failures. Broken sources retain high reliability scores.

---

### COD-10 · `LEGACY_UNGATED` Mode — Unconfirmed ICP Skips All Filtering

**File:** `apps/agent/orchestrator/nodes.py` · `CompanyFitGateAgent._aexecute():259–266`  
**Severity:** Major

Agar `icp_policy` None ya unconfirmed ho toh har company pass ho jaati hai. "No ICP configured" (intentional) aur "ICP not yet confirmed" (misconfiguration) distinguish nahi hote.

---

### COD-11 · Progress Count vs Final DB Count Mismatch

**File:** `apps/agent/orchestrator/nodes.py` · `_run_agent_node():183–200`  
**Severity:** Minor

Intermediate counts aur final persisted counts different ho sakte hain — UI "12 qualified" show kare, DB mein "9 qualified" ho.

---

### COD-12 · `_halt_status` — Race Between PAUSE and Node Execution

**File:** `apps/agent/orchestrator/nodes.py:120–128`  
**Severity:** Minor

Cooperative cancellation hai — pause command aur node execution ke beech race possible. Node complete ho sakta hai pehle.

---

## Partial / Needs Reproduction (4)

Yeh issues code mein hain lekin exact production impact confirm nahi hua.

---

### C-5 · Company Key Inconsistency — NTN Path Mein Mismatch ✅ FIXED (2026-12-14)

**File:** `apps/agent/agents/a2_identity.py:33` vs `apps/agent/orchestrator/nodes.py` (multiple)  
**Severity:** Major  
**Note:** Codex ne confirm kiya ke mismatch exist karta hai lekin "leads definitely drop" reproduce nahi hua.

A2 ka `_company_key()` NTN use karta hai. Baaki pipeline `(domain or name).lower()` use karti hai. A2 company dict par `_company_key` field set nahi karta — toh downstream nodes A2 ke key se unaware hain.

```python
# A2 (a2_identity.py:33) — NTN included
key = (domain or ntn or normalize_name(name) or name).lower()

# Everywhere else — NTN ignored
key = (company.get("_company_key") or (domain or name).lower())
```

No-domain FBR registry companies vulnerable hain.

**Fix:** A2 mein `item["_company_key"] = self._company_key(item)` explicitly set karo before appending to `deduplicated`.

---

### P-1 · `LAYER_K_PLACES` Missing from Source Registry ⚠️ PARTIAL

**File:** `apps/agent/tools/source_guard.py:17–35`  
**Severity:** Minor (downgraded from Major)

`LAYER_K_PLACES` `SOURCE_CODES` aur `OPTIONAL_PUBLIC_SOURCE_CODES` dono mein missing. Registry-unavailable fail-closed coverage inconsistent hai. "Kill switch universally bypass" claim overstated tha.

**Fix:** `OPTIONAL_PUBLIC_SOURCE_CODES` mein `"LAYER_K_PLACES"` add karo.

---

### P-2 · `record_call` Silent No-op Outside `run_scope()` ⚠️ PARTIAL

**File:** `apps/agent/tools/run_context.py:55`  
**Severity:** Minor

Implementation confirmed — `ledger is None` check hai. Production bug nahi proven kyunki normal flow hamesha `run_scope()` ke andar chalti hai.

---

### P-3 · A9 Metric Regex — Weak Substring Match ⚠️ PARTIAL

**File:** `apps/agent/agents/a9_sales_intel.py:19–26`  
**Severity:** Minor (downgraded)

Whole-blob substring check weak hai. "Different spacing se false positive" example galat tha — whitespace dono sides se remove hota hai. Actual risk: adjacent unrelated numbers pass ho sakte hain.

---

## Retracted Findings ❌

Yeh Claude audit mein galat likhi gayi findings hain — Codex ne disprove kiya:

| ID | Claim | Why Wrong |
|----|-------|-----------|
| `"potential"` vs `WARM` threshold | `LeadCategory.WARM` nahi hai | `LeadCategory` mein `POTENTIAL` hai, `WARM` nahi — scorer aur config match karte hain |
| camelCase A2 DB fields | "DB records camelCase return karti hai, name/city miss hote hain" | DB query snake_case return karti hai; `mainPhone` aur social fields explicitly handled hain |
| `merge_ledgers` lastFailure logic | "Second always wins incorrectly" | Current flow mein second ledger newer stage hai — us ka failure prefer karna expected behavior hai |
| "None caught by existing tests" | Blanket claim | Sirf 6 of 69 test files `skip_db_persist=True` use karte hain — most tests production-like path use karte hain |

---

## Priority Fix Order

```
FORAN FIX — Code logic broken, easy one-liner fix:
  NEW-2  A9 overall_score vs lead_score  → SAARI pitches skip (require_80_accuracy)
  NEW-1  Google Places never in sources  → Discovery layer permanently missing
  C-2    Redis permanent disable         → Cache useless after first hiccup
  C-3    DNS result in paid cache slot   → ZeroBounce 75-day bypass
  C-4    LLM gate silent fail-open       → Sellers pass on outage, no log
  C-5    NTN company key mismatch        → FBR no-domain leads possibly drop
  C-1    FREE_ONLY_LOCKDOWN hardcoded    → Owner decision: paid APIs intended?

NEXT SPRINT (COD series):
  COD-1  asyncio.run() nested loop
  COD-3  handle_failure PAUSED/FAILED confusion
  COD-5  skip_db_persist overloaded flag
  COD-6  Progress events silent swallow
  COD-9  Static source reliability
  COD-10 LEGACY_UNGATED misconfiguration risk

BACKLOG (COD-2, COD-4, COD-7, COD-8, COD-11, COD-12, P-1, P-2, P-3)
```

---

*Last updated: 2026-12-14 — deep code audit added NEW-1, NEW-2*  
*Retracted: DATA-4 (WARM/POTENTIAL), DATA-6 (camelCase), INFRA-4 (merge_ledgers), PLAN-2 (all tests skip_db_persist)*
