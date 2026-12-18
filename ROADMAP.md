# Master Roadmap — Verdict Integration + App Completion

> **Working style:** When user says "next", execute the next PENDING item
> autonomously — implement, test, verify, report. No intermediate questions.
> Stop only when blocked on a decision only the user can make.

---

## Status Key
- ✅ DONE
- 🔄 IN PROGRESS
- ⏳ PENDING
- ❌ BLOCKED (needs user input)

## Mansoor Final Product Decisions

- **Smart Campaign UX is FROZEN.** Sales users get a guided form; discovery
  approaches are selected automatically from service, location, industry, and
  contextual inputs. See [MANSOOR-FINAL-CAMPAIGN-UX.md](docs/codex/MANSOOR-FINAL-CAMPAIGN-UX.md).
- Changes to this decision require explicit Claude approval.

---

## Phase 1: Verdict Integration (Slices 0–6)

| # | Slice | Status | Files Changed | Notes |
|---|-------|--------|--------------|-------|
| 0 | Audit — read-only inventory | ✅ DONE | `AUDIT.md` | Every Verdict function + external call documented |
| 1 | FREE/PAID/RISKY matrix | ✅ DONE | `CAPABILITIES.md` | 53 FREE, 18 RISKY, 6 MIXED, 1 PAID, 5 DROP |
| 2 | VerdictSource adapter | ✅ DONE | `sources/verdict_source.py` | BaseSource, ProvenanceRecord, httpx, DNS-only classify, website-only harvest |
| 3 | FastAPI enrich endpoint | ✅ DONE | `main.py` | POST /internal/verdict/enrich — tested live on nestle.com, unilever.com, mitchells.com.pk |
| 4 | Offline mocked tests | ✅ DONE | `tests/test_verdict_source.py` | 7 offline tests; agent 480 passed, API 125 passed |
| 5 | Paid capability guards + docs | ✅ DONE | `CAPABILITIES.md` | Guard Implementation section: two-layer lockdown, per-flag table, enforcement contract |
| 6 | End-to-end verification | ✅ DONE | (none) | 3 live domains tested, all signals have provenance, failures visible, no scope creep |

## Phase 2: App Simplification (single-user)

| # | Task | Status | Scope |
|---|------|--------|-------|
| 7 | Role-based access control | ✅ HARDENED | Protected routes require JWT and explicit roles; legacy local-admin bypass removed |
| 8 | Single-workspace multi-user auth | 🔄 PARTIAL | Public self-registration disabled; existing admin-created user flow retained; `orgId` remains internal DB scope |
| 9 | Finalize user policy | ⏳ PENDING OWNER DECISION | Normal User permission matrix, last-admin protection, and session revocation policy |

## Phase 3: Core Feature Completion

| # | Task | Status | Scope |
|---|------|--------|-------|
| 10 | Campaign creation + dispatch flow | ✅ DONE | Already built: Web UI → API → agent dispatch → waterfall (with Verdict Layer M) |
| 11 | Lead management (CRUD) | ✅ DONE | Already built: list, detail, status, approve, assign, bulk ops, notes, audit, export |
| 12 | Verdict in enrichment pipeline | ✅ DONE | VerdictSource wired as Layer M in waterfall enrichment sequence |
| 13 | Dashboard / results view | ✅ DONE | Already built: KPIs, pipeline, cities, services, trend, governance analytics |
| 14 | Export (CSV/JSON) | ✅ DONE | Already built: filtered + selected export endpoints |

## Phase 4: Quality + Polish

| # | Task | Status | Scope |
|---|------|--------|-------|
| 15 | Full test suite (agent + API) | ✅ DONE | 480 agent + 125 API tests; 7 Verdict-specific offline tests |
| 16 | Error handling + user feedback | ✅ DONE | 11 error paths in VerdictSource; 273 HTTP exceptions in API; failures visible |
| 17 | Performance: caching + rate limits | ✅ DONE | CacheManager + RateLimiter injected; semaphore(2) + pace(0.3s) |

---

## Codex Task Chain

Detailed Codex-ready instructions for each slice:
[docs/codex/TASK-verdict-chain.md](docs/codex/TASK-verdict-chain.md)

## Execution Protocol

When user says **"next"**:
1. Pick the first ⏳ PENDING item
2. Implement fully — all code, all tests
3. Run existing test suites (`pytest` + `jest`)
4. Run the new feature if applicable
5. Update this ROADMAP.md (mark ✅, add notes)
6. Report: what changed, test results, what's next

No questions mid-execution unless genuinely blocked.
