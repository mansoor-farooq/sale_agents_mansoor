ALTER TABLE "Campaign"
ADD COLUMN "deletedAt" TIMESTAMP(3),
ADD COLUMN "deletedById" UUID;

CREATE INDEX "Campaign_orgId_deletedAt_idx" ON "Campaign"("orgId", "deletedAt");

ALTER TABLE "Campaign"
ADD CONSTRAINT "Campaign_deletedById_fkey"
FOREIGN KEY ("deletedById") REFERENCES "User"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
