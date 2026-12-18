# Task: free domain contact search (implementer: Codex)

Planned 2026-12-16 by Claude. Background: `docs/FREE-CONTACT-EXTRACTOR-PLAN.md`.
Rules: `AGENTS.md`. Do the slices in order; report after each one.

This task replaces, for these slices only, the read-only limit of Slice 8 in `TASK.md`
(website preview must not write the database). Slice C needs that write.

## Slice A: stop wrong person-to-email matches (first, urgent)

Reproduced offline on 2026-12-16:

| Input | Wrong result |
|---|---|
| JSON-LD with two Person nodes, only one has `email`/`telephone` | both get it |
| Team card for a director with only `General: info@...` | `info@` stored as the person's email |
| Named manager with `is_fallback_route`, company list has `ali.khan@` | Sara gets `ali.khan@` |

Fix:

1. `tools/page_facts.py`, `attach_person_channels`: for JSON-LD use only that Person node's own
   `email` and `telephone`, never a search of the whole script.
2. Same function, DOM blocks: attach an email only if the block has exactly one, and it is not a
   shared inbox (`info`, `sales`, `contact`, `hr`, `admin`, `support`, `careers`, `hello`, `office`).
   Same "exactly one" rule for phone.
3. `agents/a6_enrichment.py`: the `observed_emails[0]` and company phone/WhatsApp fallback applies
   only when the record has no `full_name`. A named person follows the `email_belongs_to` rule.

Campaign runs may already have saved wrong emails: `a5_dm_finder.py` reads these records and
`tools/db.py` stores them. Report a read-only count of suspects (same `businessEmail` on 2+
decision-makers of one company). Do not change or delete rows without the user's yes.

Done: the three cases above are new tests; both suites pass.

## Slice B: show what is already extracted

- `main.py` preview returns `person` records too.
- `apps/web/.../companies/page.tsx` reads `observed_at` and `excerpt` (today it reads `fetched_at`,
  `passage`), and lists decision-makers separately from company contacts.
- `PHONE_REGEX` also matches area codes such as 041, 042, 051. Tests included.
- Preview always queues `/contact`, `/about`, `/team`, `/careers`, `/sitemap.xml` within its limits.

## Slice C: save, then answer from the database

- Normalize the URL to a domain (`https://www.x.com/` and `x.com` are one lookup), scoped by `orgId`.
- Reuse `Company`, `DecisionMaker`, `SourceDocument`, `Claim` (excerpt and source URL live there).
  No new migration expected; if one is needed, stop and say why.
- Fresh (under 30 days): return saved result, 0 website fetches. Older: return it with the checked
  date and offer refresh.
- Repeat searches update rows, never duplicate. A failed or blocked crawl never erases saved facts.
- Report partial coverage and the reason.

Done: second search of a domain makes 0 fetches and 0 paid calls; one org cannot read another's rows.

## Slice D (owner clarified)

Role search across saved companies. Capture source-backed public work emails for sales users to contact
outside this application. The app does not send email or probe recipient SMTP servers.

## Not in scope

No guessed email patterns. No paid providers. No LinkedIn scraping. No "biggest buyer" ranking
(needs dated purchasing evidence).
