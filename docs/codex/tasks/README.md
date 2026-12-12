# Task queue (Phase 2)

Ready-to-run slices, in order. The active task is always
[`../TASK.md`](../TASK.md); these are the **next conditions** promoted into it, one
at a time, after the current task passes the
[`evidence-engineer`](../skills/evidence-engineer.md) self-review gate (§6). Each
slice is self-contained, shadow-mode, additive, and names its exact files and
tests.

| # | Slice | Status | Depends on |
|---|---|---|---|
| 01 | [versioned-icp-wiring](phase2-01-versioned-icp-wiring.md) — carry the owner-confirmed, versioned `IcpPolicy` into the shadow decision via A8 state. | **Complete** | — |
| 02 | Exclusion checks (rule E2) — reject existing customers, competitors, suppressed. | **Partial** — tenant-scoped suppression entries match exactly; full-list coverage is blocked. | **Human input: the actual customer/competitor exclusion lists.** Non-matches stay `UNKNOWN` until those lists are supplied and completeness is confirmed. |
| 03 | Normalized claim/evidence storage — persist `page_facts` as `Claim` rows (additive migration `0012`). | Not drafted | 01 |
| 04 | API enforcement — recheck gate, claim expiry and suppression on approve/export; allow-list campaign config keys. | Not drafted | 03 |
| 05 | UI — per-field source, excerpt, observed/checked dates, rejection reasons, run shortfall; replace heuristic labels. | Not drafted | 04 |

A slice is drafted only when it can name real symbols and real tests (grounding).
A slice blocked on a human decision is **not** drafted with a guessed default — it
waits, and the run reports the open question instead (slice 02 is the live
example: it needs your customer/competitor lists).
