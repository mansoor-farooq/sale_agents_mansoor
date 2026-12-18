-- Keep Campaign runtime fields in sync with prisma/schema.prisma.
-- IF NOT EXISTS makes this safe against a partially-applied/manual schema fix.
ALTER TABLE "Campaign"
ADD COLUMN IF NOT EXISTS "errorLog" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "Campaign"
ADD COLUMN IF NOT EXISTS "stageResults" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "Campaign"
ADD COLUMN IF NOT EXISTS "runSummary" JSONB;
