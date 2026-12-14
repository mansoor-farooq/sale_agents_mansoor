# Slice 94 — Evidence-schema deployment readiness

Status: `PENDING_REVIEW`

## Read-only findings

- `npx prisma migrate status` reported 12 migrations and one unapplied
  migration: `0012_claims_evidence`.
- A read-only `information_schema.tables` query found `Evidence` but did not
  find `SourceDocument` or `Claim`.
- The live campaign therefore correctly emitted
  `Evidence tables unavailable; validated claims retained only in lead metadata`.
- The existing offline compatibility test
  `apps/agent/tests/test_legacy_schema_evidence_fallback.py` proves company/lead
  persistence is not rolled back and raw page text is not persisted when those
  tables are absent.
- The current live campaign still has legacy `Evidence` rows (the Shan lead
  has 2 evidence records); this finding concerns the newer claim/source tables,
  not a claim that all evidence is missing.

## Required human deployment action

Apply Prisma migration `0012_claims_evidence` in the intended deployment
environment using the normal controlled release process, then rerun the
read-only status/table check. Codex did not run a migration, reset, seed, or
modify any database row.

## Verification

- Prisma status: exit `1` with explicit unapplied migration output (no mutation)
- Table-presence query: `Evidence` only among the three target tables
- No application code or tests changed in this slice
- No paid provider or Gemini call

## Limit

Until the migration is applied by an authorized operator, validated claims are
available in lead metadata/evidence shadow and the warning remains visible; the
full normalized Claim/SourceDocument persistence contract is not yet live.
