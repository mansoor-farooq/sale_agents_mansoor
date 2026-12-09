# Rules for coding agents (Codex)

Current task: [docs/codex/TASK.md](docs/codex/TASK.md). Do only that task. Follow the single skill in [docs/codex/skills/evidence-engineer.md](docs/codex/skills/evidence-engineer.md); run its self-review gate (§6) before reporting, and escalate dangerous diffs — fabrication, security, tenancy, irreversible actions — to Claude for an independent check.

## The skill

The rules below are the hard floor. The complete *how-to* for working in this repo
is **one file**: [docs/codex/skills/evidence-engineer.md](docs/codex/skills/evidence-engineer.md).
Load it and this file — nothing else is required. It carries the build loop,
grounding (anti-hallucination), verification, the hard safety lines, the
evidence/eligibility rules, and a self-review gate that escalates dangerous diffs
to Claude. Keeping it to one file is deliberate: fewer tokens per run, one source
of truth that cannot drift.

## Protect the working tree

Guard existing uncommitted work against destructive git operations.

- Never run destructive git commands: `git checkout`, `git restore`, `git reset`, `git stash`, `git clean`, `git rebase`, `git push --force`, or switch branches.
- Safe `git add`, `git commit`, and non-force `git push` on the current branch are allowed **only when explicitly requested by the user**. Always verify `git status` first and never stage `.env`, secrets, or logs.
- Read-only git (`status`, `diff`, `log`) is fine.
- Never delete or rename a file.

## No rewriting

- Change only the files the task lists, and only the lines the task needs.
- Never rewrite a whole file. Never reformat, reorder imports, change line endings or "clean up" code you were not asked to touch.
- Existing tests are the specification. Do not edit, delete, skip, xfail or loosen any of them. Only append new tests where the task says.
- If an existing test fails, fix your code, not the test. If you believe a test is wrong, stop and report it.

## Safety

- Never print `.env` values, and never commit or push `.env` or any keys/secrets into git or source files. Editing local `.env` is allowed **only when explicitly requested by the user** (and when permitted by host safety hooks).
- No live calls to Serper, Tavily, Apollo, Hunter, Prospeo, CUFinder or ZeroBounce. They cost money. Tests mock them.
- Do not run database seed or migration commands.
- Do not add dependencies.

## Product rules

- Never invent a company, person, email, phone or fact. Unknown stays empty.
- A search filter (city, industry, area) is not an observed fact about a company.
- A provider failure must stay visible. Never turn an error into an empty result silently.

## Verify before reporting

```powershell
cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m pytest -q
```

```powershell
cd E:\sale_agents\apps\api; npx jest
```

Report: files changed, the diff, the exact last lines of each test command, and anything you did not do. Never say a test passed unless you ran it.
