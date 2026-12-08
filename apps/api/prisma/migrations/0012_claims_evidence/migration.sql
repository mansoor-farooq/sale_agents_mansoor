CREATE TABLE "SourceDocument" (
    "id" TEXT NOT NULL,
    "orgId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "retrievedAt" TIMESTAMP(3) NOT NULL,
    "observedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SourceDocument_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Claim" (
    "id" TEXT NOT NULL,
    "orgId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "subjectId" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "sourceDocumentId" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "basis" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "sourceContentHash" TEXT NOT NULL,
    "retrievedAt" TIMESTAMP(3) NOT NULL,
    "observedAt" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "verificationMethod" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Claim_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SourceDocument_orgId_companyId_contentHash_key"
    ON "SourceDocument"("orgId", "companyId", "contentHash");
CREATE INDEX "SourceDocument_orgId_companyId_idx"
    ON "SourceDocument"("orgId", "companyId");
CREATE INDEX "Claim_orgId_companyId_field_idx"
    ON "Claim"("orgId", "companyId", "field");
CREATE INDEX "Claim_sourceDocumentId_idx" ON "Claim"("sourceDocumentId");

ALTER TABLE "SourceDocument"
    ADD CONSTRAINT "SourceDocument_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SourceDocument"
    ADD CONSTRAINT "SourceDocument_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Claim"
    ADD CONSTRAINT "Claim_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Claim"
    ADD CONSTRAINT "Claim_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Claim"
    ADD CONSTRAINT "Claim_sourceDocumentId_fkey"
    FOREIGN KEY ("sourceDocumentId") REFERENCES "SourceDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
