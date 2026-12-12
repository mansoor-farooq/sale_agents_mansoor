# Slice 52 — Transient A3 to A8 source-document forwarding

Status: `PENDING_REVIEW` (continuous mode)

## What was done

- A3 carries `SourceDocument` objects in the in-memory
  `transient_source_documents_by_company` state map.
- `EnrichedCompany._transient_source_documents` is a Pydantic `PrivateAttr`,
  and A3 clears it before serializing the company. Page text is not persisted
  in `raw_data`, DB payloads, cache payloads, progress events, or
  `evidenceShadow`.
- A8 consumes the transient documents for deterministic
  `validate_evidence()` checks, allowing multi-page and >2000-character source
  quotes to reach the final shadow validator. The scoring node and failure
  paths clear the transient map after use.
- Existing offline coverage is in
  `apps/agent/tests/test_transient_a3_a8_sources.py`; no existing test body was
  changed.

## Verification

- Focused transient-source tests: included in the full suite and green.
- Agent: `410 passed, 1 warning in 45.55s` (`pytest -q`)
- API: `Test Suites: 19 passed, 19 total`; `Tests: 116 passed, 116 total`
  (`npx jest --runInBand`, 17.622s reported by Jest)
- `git diff --check`: exit code `0` (only existing LF/CRLF warnings)

## What is next

- Run the offline end-to-end free-only graph fixture from A2 through A8.
- Keep the 150-company human gold set as the only valid source for benchmark
  precision/recall labels.

## Known limitations

- Gemini remains disabled by the default cap/RPM policy; the test uses mocked
  quota/model boundaries only.
- This slice does not persist source documents or add a database schema.
