CREATE TABLE IF NOT EXISTS "SalesTask" (
  "id" TEXT NOT NULL,
  "orgId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "assignedToId" UUID NOT NULL,
  "createdById" UUID,
  "title" TEXT NOT NULL,
  "taskType" TEXT NOT NULL DEFAULT 'FOLLOW_UP',
  "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "dueAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesTask_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SalesTask_orgId_assignedToId_status_dueAt_idx" ON "SalesTask"("orgId", "assignedToId", "status", "dueAt");
CREATE INDEX IF NOT EXISTS "SalesTask_leadId_idx" ON "SalesTask"("leadId");

ALTER TABLE "SalesTask"
  ADD CONSTRAINT "SalesTask_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SalesTask_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SalesTask_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "SalesTask_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "Deal" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "orgId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "ownerId" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "stage" TEXT NOT NULL DEFAULT 'DISCOVERY',
  "valuePkr" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "expectedCloseAt" TIMESTAMP(3),
  "nextStep" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Deal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Deal_orgId_ownerId_stage_idx" ON "Deal"("orgId", "ownerId", "stage");
CREATE INDEX IF NOT EXISTS "Deal_leadId_idx" ON "Deal"("leadId");

ALTER TABLE "Deal"
  ADD CONSTRAINT "Deal_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "Deal_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "Deal_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "Deal_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "SuppressionEntry" (
  "id" TEXT NOT NULL,
  "orgId" UUID NOT NULL,
  "entryType" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "reason" TEXT NOT NULL DEFAULT 'OPT_OUT',
  "notes" TEXT,
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SuppressionEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SuppressionEntry_orgId_entryType_value_key" ON "SuppressionEntry"("orgId", "entryType", "value");
CREATE INDEX IF NOT EXISTS "SuppressionEntry_orgId_entryType_idx" ON "SuppressionEntry"("orgId", "entryType");

ALTER TABLE "SuppressionEntry"
  ADD CONSTRAINT "SuppressionEntry_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SuppressionEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;