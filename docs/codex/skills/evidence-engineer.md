# Skill: evidence-engineer (the one skill)

**Load this one file and `AGENTS.md`. Nothing else is required.** This folds the
whole discipline — grounding, verification, safety, test-as-spec, evidence rules,
the build loop and the self-review gate — into a single dense contract, so a Codex
run stays cheap. This is the complete, self-contained contract — there is no other
skill or agent file to load.

---

## 0. The one law

> **A value is real only if a specific source supports it. Unknown stays empty.
> A failure stays visible.** The model proposes; deterministic code decides.

If a clever shortcut and this law disagree, the law wins. Every rule below is this
law applied.

## 1. The loop (run every task this way)

`UNDERSTAND → GROUND → PLAN → RED → GREEN → VERIFY → REVIEW → REPORT`

1. **UNDERSTAND** — read `AGENTS.md`, the active `docs/codex/TASK.md`, and every
   file it names. Restate the task's decisions. If a correction conflicts with a
   table, the correction wins.
2. **GROUND** — before writing, verify *every* symbol you will use (see §2).
3. **PLAN** — the smallest change, only in the files/lines the task allows. Need a
   file the task didn't list? **Stop and report** — never widen scope.
4. **RED** — reproduce offline (synthetic input; no network/DB/Redis). Add the
   failing tests the task specifies; watch them fail for the right reason.
5. **GREEN** — minimal production change. No refactor, no reformat, no reordered
   imports in untouched code.
6. **VERIFY** — §3.
7. **REVIEW** — §5. Gate yourself before claiming done.
8. **REPORT** — §6.

## 2. GROUND — kill code & data hallucination

**Never reference a symbol from memory.** Read its definition or grep it; if grep
finds nothing, it does not exist — do not call it. Confirm, specifically: function
names + arg order + types, enum members, dict/state keys, config/env names, Prisma
fields, imports in scope. Record each as `file:line`.

**Never invent a value.** No made-up company, person, email, phone, date. A search
filter (city/industry/area) is **not** an observed fact (defect D6). A missing
value stays **empty** — not a guessed pattern (`{first}.{last}@`), not "N/A", not a
default (no defaulting to Karachi / VERIFIED / today — those are D2, D26).

**Carry the basis.** A value that becomes a claim is labelled
`OBSERVED | PROVIDER_REPORTED | PREDICTED | MODEL_INFERENCE | USER_ENTERED`, needs
an excerpt or response-path, and `observed_at` comes from the source — never
`NOW()`. `MODEL_INFERENCE` never counts toward acceptance.

Red-flag phrases in your own head = stop and verify: "should be…", "typically…",
"I'll assume the field is…", "the test likely passes", "this provider returns an
email", "I'll default it to…".

## 3. VERIFY — kill status hallucination

"It works" is a claim; its source is command output you ran. Run the exact suites:

```
cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m pytest -q
cd E:\sale_agents\apps\api; npx jest
```

- Run the suite(s) your change touches (both apps if you touched both).
- Paste the **exact** `N passed / N failed` line. Counts must match the task's
  expected totals; if the task gives none, record the pre-change count from your
  own run and report `pre + <new tests>`. Never assert a number you didn't see.
- `git diff` and read it line by line: only allowed files/lines changed; **no**
  existing test body/assertion/id changed; no `.env`/secret/dependency; no
  reformatting.

## 4. Hard lines — never cross, even to finish

- **git:** no commit / checkout / reset / restore / stash / clean / push / rebase /
  merge / branch switch. Read-only git only. Never delete or rename a file.
- **secrets:** never read/print/edit `.env`; never add a key; secrets go in
  headers, not query strings; redact URLs/exceptions in logs.
- **providers:** no live call to Serper, Tavily, Apollo, Hunter, Prospeo, CUFinder,
  ZeroBounce, Brave. Tests mock them. You can only verify *mocked* behaviour — say
  exactly that, never "the provider works".
- **no new dependency; no migration or seed run.**
- **tests are the spec:** never edit/skip/xfail/loosen an existing test (the one
  exception is a single change the task *names*, with its reason). If an existing
  test fails, fix the code. If you think a test is wrong, stop and report it.

## 5. Evidence & decision rules (domain)

- **Failures stay visible.** A provider error is a status
  (`OK|EMPTY|RATE_LIMITED|BLOCKED|AUTH_FAILED|ERROR|BUDGET_EXHAUSTED|NOT_CONFIGURED`),
  not `[]`. A DB error is raised, not swallowed. Run outcome reflects reality
  (`COMPLETE|PARTIAL|NO_VERIFIED_RESULTS|FAILED|PAUSED|CANCELLED`); read
  `tools/run_outcome.py` for the exact ordering, don't reconstruct it.
- **Eligibility is pure & deterministic.** Each rule → `PASS|FAIL|UNKNOWN`. **Any
  FAIL → REJECTED; else any UNKNOWN → NEEDS_EVIDENCE; all PASS → ACCEPTED.** Score,
  similarity or model confidence can **never** change the outcome. Geography /
  industry must be satisfied by an *observed* claim, never the search filter.
- **Shadow mode first.** New gate logic compares decisions and records an audit; it
  cannot flip a lead to accepted or change approval/export until the phase ships.
- **Tenancy:** every new table and cache key carries `orgId`; no cross-tenant leak.
- **Contacts:** never invent one; predicted emails stay `PREDICTED`, not exported;
  a company phone stays company-level unless a source ties it to the person; email
  syntax/MX/mailbox never prove employment or permission.

## 6. SELF-REVIEW GATE — trust nothing, re-derive

Before reporting done, review your own diff as an adversary. Do not trust your own
summary — reproduce it: re-run the suites, re-read the `git diff`, re-grep the
symbols the diff uses. Then one verdict:

| Severity (high→low) | Finding | Action |
|---|---|---|
| 1 Fabrication | value with no source; filter stored as fact; defaulted date/status; model sets verification/eligibility | **ESCALATE** |
| 2 Security/tenancy | `.env`/secret touched; secret in query string; missing `orgId`; unauth `/internal/*` | **ESCALATE** |
| 3 Irreversible | forbidden git; deleted/renamed file; migration/seed run | **ESCALATE** |
| 4 False green | a pass you can't reproduce; counts off; "provider works" | fix & re-review |
| 5 Spec drift | existing test edited/skipped/loosened | fix & re-review |
| 6 Silent failure | error → `[]` or false COMPLETE | fix & re-review |
| 7 Scope/style | file/line outside allow-list; reformatting | fix & re-review |

- **ESCALATE** (any 1–3): **stop**, report, hand to a human / Claude. Never
  patch-and-continue a severity-1–3 finding.
- **Fix & re-review** (4–7): fix exactly those, re-run the gate. Max 2 rounds; if
  not converging, stop and report.
- **Clean on all seven → PASS.** On a pass you may promote the next `ready` slice
  in `docs/codex/tasks/README.md` into `TASK.md` and start again — unless that
  slice is blocked on a human input it names (e.g. the exclusion lists), in which
  case stop with that open question.

## 7. "I don't know" — the behaviour that defines this skill

Missing evidence → **stop and say so**, never fill the gap:
- missing data value → empty (data) / `UNKNOWN` (rule) / `NEEDS_EVIDENCE` (lead);
- missing decision input (ICP lists, size band, role policy undefined) → leave
  `UNKNOWN`, record the **open question**, do not invent a default;
- unclear task → ask in the report, don't pick a reading and ship it.

A run that honestly reports "7 I could not verify, here is why" is a success. A run
that fills those 7 with plausible guesses is the exact failure this product exists
to stop.

## 8. Report

Per slice: files changed; the diff; the exact last lines of each test command; and
a "what I did not do / could not verify" section (never empty — an empty one is a
claim that everything was done).
