CREATE TABLE IF NOT EXISTS "WaterfallDefinition" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "orgId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "targetField" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isReusable" BOOLEAN NOT NULL DEFAULT true,
  "stopCriteria" TEXT NOT NULL DEFAULT 'VERIFIED',
  "maxCreditsPerRun" INTEGER NOT NULL DEFAULT 50,
  "steps" JSONB NOT NULL DEFAULT '[]',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WaterfallDefinition_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "WaterfallDefinition_orgId_code_version_key" ON "WaterfallDefinition"("orgId", "code", "version");
CREATE INDEX IF NOT EXISTS "WaterfallDefinition_orgId_targetField_isActive_idx" ON "WaterfallDefinition"("orgId", "targetField", "isActive");

ALTER TABLE "WaterfallDefinition"
  ADD CONSTRAINT "WaterfallDefinition_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "WaterfallDefinition_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "ProviderBudget" (
  "id" TEXT NOT NULL,
  "orgId" UUID NOT NULL,
  "sourceCode" TEXT NOT NULL,
  "monthlyLimitCredits" INTEGER NOT NULL DEFAULT 1000,
  "usedCredits" INTEGER NOT NULL DEFAULT 0,
  "dailyLimitCalls" INTEGER NOT NULL DEFAULT 500,
  "usedCallsToday" INTEGER NOT NULL DEFAULT 0,
  "resetAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProviderBudget_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProviderBudget_orgId_sourceCode_key" ON "ProviderBudget"("orgId", "sourceCode");
CREATE INDEX IF NOT EXISTS "ProviderBudget_orgId_idx" ON "ProviderBudget"("orgId");

ALTER TABLE "ProviderBudget"
  ADD CONSTRAINT "ProviderBudget_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "EnrichmentRun" (
  "id" TEXT NOT NULL,
  "orgId" UUID NOT NULL,
  "waterfallId" UUID NOT NULL,
  "triggeredById" UUID,
  "companyId" UUID,
  "isDryRun" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'COMPLETED',
  "totalCreditsUsed" INTEGER NOT NULL DEFAULT 0,
  "recordsProcessed" INTEGER NOT NULL DEFAULT 0,
  "winningSourceCode" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "EnrichmentRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EnrichmentRun_orgId_startedAt_idx" ON "EnrichmentRun"("orgId", "startedAt");
CREATE INDEX IF NOT EXISTS "EnrichmentRun_waterfallId_startedAt_idx" ON "EnrichmentRun"("waterfallId", "startedAt");

ALTER TABLE "EnrichmentRun"
  ADD CONSTRAINT "EnrichmentRun_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "EnrichmentRun_waterfallId_fkey" FOREIGN KEY ("waterfallId") REFERENCES "WaterfallDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "EnrichmentRun_triggeredById_fkey" FOREIGN KEY ("triggeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "EnrichmentFieldLog" (
  "id" TEXT NOT NULL,
  "orgId" UUID NOT NULL,
  "runId" TEXT NOT NULL,
  "companyId" UUID,
  "targetField" TEXT NOT NULL,
  "stepOrder" INTEGER NOT NULL,
  "sourceCode" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "qualityStatus" TEXT,
  "confidence" DOUBLE PRECISION,
  "creditsUsed" INTEGER NOT NULL DEFAULT 0,
  "failureReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EnrichmentFieldLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EnrichmentFieldLog_orgId_createdAt_idx" ON "EnrichmentFieldLog"("orgId", "createdAt");
CREATE INDEX IF NOT EXISTS "EnrichmentFieldLog_runId_stepOrder_idx" ON "EnrichmentFieldLog"("runId", "stepOrder");

ALTER TABLE "EnrichmentFieldLog"
  ADD CONSTRAINT "EnrichmentFieldLog_runId_fkey" FOREIGN KEY ("runId") REFERENCES "EnrichmentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;