CREATE TABLE IF NOT EXISTS "SavedIcp" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "orgId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isTemplate" BOOLEAN NOT NULL DEFAULT false,
  "industries" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "cities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "provinces" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "companySizes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "businessTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "technologies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "buyingSignals" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "targetServices" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "discoveryMode" "DiscoveryMode" NOT NULL DEFAULT 'INDUSTRY_DISCOVERY',
  "lastMatchedCount" INTEGER NOT NULL DEFAULT 0,
  "lastUsedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SavedIcp_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SavedIcp_orgId_isTemplate_idx" ON "SavedIcp"("orgId", "isTemplate");
CREATE INDEX IF NOT EXISTS "SavedIcp_orgId_updatedAt_idx" ON "SavedIcp"("orgId", "updatedAt");

ALTER TABLE "SavedIcp"
  ADD CONSTRAINT "SavedIcp_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SavedIcp_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Campaign" ADD COLUMN IF NOT EXISTS "icpId" UUID;
CREATE INDEX IF NOT EXISTS "Campaign_icpId_idx" ON "Campaign"("icpId");
ALTER TABLE "Campaign"
  ADD CONSTRAINT "Campaign_icpId_fkey" FOREIGN KEY ("icpId") REFERENCES "SavedIcp"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "CompanySignal" (
  "id" TEXT NOT NULL,
  "orgId" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "signalCategory" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT,
  "sourceCode" TEXT NOT NULL,
  "evidenceUrl" TEXT NOT NULL,
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.75,
  "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "isVerified" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompanySignal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CompanySignal_orgId_companyId_observedAt_idx" ON "CompanySignal"("orgId", "companyId", "observedAt");
CREATE INDEX IF NOT EXISTS "CompanySignal_orgId_signalCategory_idx" ON "CompanySignal"("orgId", "signalCategory");

ALTER TABLE "CompanySignal"
  ADD CONSTRAINT "CompanySignal_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CompanySignal_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;