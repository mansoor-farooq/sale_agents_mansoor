ALTER TABLE "SourceConfig"
  ADD COLUMN IF NOT EXISTS "sourceType" TEXT NOT NULL DEFAULT 'PUBLIC_WEB',
  ADD COLUMN IF NOT EXISTS "permissionStatus" TEXT NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS "healthStatus" TEXT NOT NULL DEFAULT 'HEALTHY',
  ADD COLUMN IF NOT EXISTS "killSwitch" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "concurrencyLimit" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS "cadenceMinutes" INTEGER NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS "lastCheckedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "lastSuccessAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "lastError" TEXT,
  ADD COLUMN IF NOT EXISTS "pausedReason" TEXT,
  ADD COLUMN IF NOT EXISTS "pausedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "retryAfterAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "circuitOpenUntil" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "SourceConfig_orgId_healthStatus_idx" ON "SourceConfig"("orgId", "healthStatus");

CREATE TABLE IF NOT EXISTS "SourceIncident" (
  "id" TEXT NOT NULL,
  "orgId" UUID NOT NULL,
  "sourceId" UUID NOT NULL,
  "sourceCode" TEXT NOT NULL,
  "httpStatus" INTEGER,
  "incidentType" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "retryAfterSec" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "resolvedById" UUID,
  "resolvedAt" TIMESTAMP(3),
  "resolutionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SourceIncident_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SourceIncident_orgId_status_createdAt_idx" ON "SourceIncident"("orgId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "SourceIncident_sourceId_status_idx" ON "SourceIncident"("sourceId", "status");

CREATE TABLE IF NOT EXISTS "SourceSyncHistory" (
  "id" TEXT NOT NULL,
  "orgId" UUID NOT NULL,
  "sourceId" UUID NOT NULL,
  "sourceCode" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "recordsFetched" INTEGER NOT NULL DEFAULT 0,
  "durationMs" INTEGER,
  "errorSummary" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "SourceSyncHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SourceSyncHistory_orgId_startedAt_idx" ON "SourceSyncHistory"("orgId", "startedAt");
CREATE INDEX IF NOT EXISTS "SourceSyncHistory_sourceId_startedAt_idx" ON "SourceSyncHistory"("sourceId", "startedAt");

ALTER TABLE "SourceIncident"
  ADD CONSTRAINT "SourceIncident_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SourceIncident_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "SourceConfig"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SourceIncident_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SourceSyncHistory"
  ADD CONSTRAINT "SourceSyncHistory_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SourceSyncHistory_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "SourceConfig"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill sensible sourceType values for existing seeded layers
UPDATE "SourceConfig" SET "sourceType" = 'INTERNAL_DB' WHERE "code" = 'LAYER_A_INTERNAL';
UPDATE "SourceConfig" SET "sourceType" = 'PUBLIC_REGISTRY' WHERE "code" IN ('LAYER_B_FBR', 'LAYER_D_SECP');
UPDATE "SourceConfig" SET "sourceType" = 'DIRECTORY_IMPORT' WHERE "code" = 'LAYER_C_CHAMBERS';
UPDATE "SourceConfig" SET "sourceType" = 'SEARCH_API' WHERE "code" = 'LAYER_E_SEARCH';
UPDATE "SourceConfig" SET "sourceType" = 'COMMERCIAL_B2B' WHERE "code" = 'LAYER_I_B2B';
