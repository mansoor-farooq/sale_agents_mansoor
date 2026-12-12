# 39 — Generic event-heading contact guard

**Status:** PENDING_REVIEW — implemented; independent reviewer has not issued a
separate PASS.

## What was done

- Added `_is_person_name()` and a conservative generic-heading deny pattern in
  `apps/agent/tools/page_facts.py`.
- JSON-LD Person and same-DOM-block extraction now reject generic event, award,
  conference, festival, celebration, and day headings while retaining valid
  names such as `Ayesha Khan` with `Managing Director`.
- Added `apps/agent/tests/test_contact_name_guard.py` with positive and negative
  offline regressions.
- The live Tapal result that previously appeared as
  `International Women’s Day / founder` is no longer exported as a person.

## Verification

- Focused tests: `2 passed, 1 warning in 1.16s` (exit 0).
- Agent full suite: `393 passed, 1 warning in 46.14s` (exit 0).
- API full suite: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116
  total` (exit 0).
- `git diff --check`: exit 0; only existing LF/CRLF conversion warnings.
- Post-fix four-site live pilot: `19` pages, `7` contacts, `0` person contacts,
  `0` unsourced contacts, `0` paid/Gemini calls.

## Limitations

- The guard is intentionally conservative; ambiguous names remain absent rather
  than being guessed. Human review is still required for official domains and
  FMCG qualification.
