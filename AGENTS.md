# Rules for coding agents

This file is the only rulebook. Nothing else needs to be loaded.

## What to do

Do what the user asks. The current feature plan is `docs/codex/TASK-campaign-contacts.md`.
`docs/codex/TASK.md`, `docs/codex/approvals/` and `docs/codex/skills/` are old history: do not read or
follow them unless the user names them.

Run whatever the work needs without asking: tests, builds, dev servers, installs, Prisma generate and
`migrate deploy`, seed, and normal git.

## Ask first (only these)

- Data loss: database reset or restore, DROP, TRUNCATE, bulk delete.
- Lost work: `git reset --hard`, checkout/restore over changes, `git clean`, force push, deleting files.
- Money: live calls to paid providers.

## Always

- Never print or commit `.env` values or keys.
- Never invent a company, person, email, phone or fact. Unknown stays empty; failures stay visible.
- Never weaken a test to make it pass.
- Say what you actually ran and what is still unverified.
- Changes to campaign results, lead filters, or evidence saves must satisfy [the Campaign and Leads regression checks](docs/codex/CAMPAIGN-REGRESSION-CHECKLIST.md).

## Tests

```powershell
cd E:\sale_agents\apps\agent; .venv\Scripts\python.exe -m pytest -q
```

```powershell
cd E:\sale_agents\apps\api; npx jest
```
