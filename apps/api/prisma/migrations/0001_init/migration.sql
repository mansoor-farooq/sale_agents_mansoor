-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'SALES_MANAGER', 'RESEARCHER', 'SALES_REP', 'READ_ONLY');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('PENDING', 'RUNNING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DiscoveryMode" AS ENUM ('INDUSTRY_DISCOVERY', 'SERVICE_OPPORTUNITY', 'GEOGRAPHIC', 'SOURCE_IMPORT', 'CROSS_SELL', 'SIMILAR_COMPANY');

-- CreateEnum
CREATE TYPE "AgentStage" AS ENUM ('DISCOVERY', 'IDENTITY_RESOLUTION', 'RESEARCH', 'OPPORTUNITY_ANALYSIS', 'DM_FINDER', 'CONTACT_ENRICHMENT', 'VERIFICATION', 'LEAD_SCORING', 'SALES_INTELLIGENCE', 'COMPLETED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'FAILED_REVIEW_REQUIRED', 'SKIPPED_DUPLICATE');

-- CreateEnum
CREATE TYPE "EmailStatus" AS ENUM ('VERIFIED', 'LIKELY_VALID', 'CATCH_ALL', 'UNVERIFIED', 'INVALID');

-- CreateEnum
CREATE TYPE "PhoneSource" AS ENUM ('VERIFIED_BUSINESS', 'PUBLICLY_LISTED', 'B2B_PROVIDER', 'UNVERIFIED');

-- CreateEnum
CREATE TYPE "PersonStatus" AS ENUM ('VERIFIED', 'PROBABLE_MATCH', 'UNVERIFIED');

-- CreateEnum
CREATE TYPE "LeadCategory" AS ENUM ('HOT', 'STRONG', 'POTENTIAL', 'LOW_PRIORITY');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('DISCOVERED', 'RESEARCHING', 'QUALIFIED', 'NEEDS_REVIEW', 'VERIFIED', 'APPROVED', 'ASSIGNED', 'CONTACTED', 'REPLIED', 'INTERESTED', 'MEETING_SCHEDULED', 'PROPOSAL_SENT', 'NEGOTIATION', 'WON', 'LOST', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "NoteType" AS ENUM ('GENERAL', 'CALL_LOG', 'MEETING', 'FOLLOW_UP', 'SYSTEM');

-- CreateTable
CREATE TABLE "Organization" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "orgId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'SALES_REP',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "passwordResetToken" TEXT,
    "passwordResetExpiresAt" TIMESTAMP(3),
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "mfaSecret" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceConfig" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "orgId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "signals" JSONB NOT NULL DEFAULT '[]',
    "dmRoles" JSONB NOT NULL DEFAULT '[]',
    "qualificationRules" JSONB NOT NULL DEFAULT '{}',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceConfig" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "orgId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "layer" INTEGER NOT NULL,
    "reliabilityScore" DOUBLE PRECISION NOT NULL DEFAULT 0.7,
    "rateLimit" JSONB NOT NULL DEFAULT '{}',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "apiKeyRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SourceConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoringConfig" (
    "id" TEXT NOT NULL,
    "orgId" UUID NOT NULL,
    "weights" JSONB NOT NULL,
    "thresholds" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScoringConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "orgId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "mode" "DiscoveryMode" NOT NULL DEFAULT 'INDUSTRY_DISCOVERY',
    "status" "CampaignStatus" NOT NULL DEFAULT 'PENDING',
    "config" JSONB NOT NULL DEFAULT '{}',
    "totalDiscovered" INTEGER NOT NULL DEFAULT 0,
    "totalResearched" INTEGER NOT NULL DEFAULT 0,
    "totalQualified" INTEGER NOT NULL DEFAULT 0,
    "totalFailed" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentJobBatch" (
    "id" TEXT NOT NULL,
    "orgId" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "totalJobs" INTEGER NOT NULL DEFAULT 0,
    "completedJobs" INTEGER NOT NULL DEFAULT 0,
    "failedJobs" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentJobBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentJob" (
    "id" TEXT NOT NULL,
    "orgId" UUID NOT NULL,
    "batchId" TEXT NOT NULL,
    "companyId" UUID,
    "currentStage" "AgentStage" NOT NULL DEFAULT 'DISCOVERY',
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "maxRetries" INTEGER NOT NULL DEFAULT 3,
    "stageResults" JSONB NOT NULL DEFAULT '{}',
    "errorLog" JSONB NOT NULL DEFAULT '[]',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentJob_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "Company" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "orgId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "domain" TEXT,
    "website" TEXT,
    "hasWebsite" BOOLEAN NOT NULL DEFAULT false,
    "ntn" TEXT,
    "secp_id" TEXT,
    "industry" TEXT,
    "subIndustry" TEXT,
    "businessType" TEXT,
    "companySize" TEXT,
    "estimatedEmployees" INTEGER,
    "products" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "brands" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "branchCount" INTEGER,
    "city" TEXT,
    "area" TEXT,
    "province" TEXT,
    "country" TEXT NOT NULL DEFAULT 'Pakistan',
    "fullAddress" TEXT,
    "coordinates" DOUBLE PRECISION[] NOT NULL DEFAULT ARRAY[]::DOUBLE PRECISION[],
    "websiteHasEcommerce" BOOLEAN NOT NULL DEFAULT false,
    "websiteLastAnalyzed" TIMESTAMP(3),
    "linkedinUrl" TEXT,
    "facebookUrl" TEXT,
    "instagramUrl" TEXT,
    "twitterUrl" TEXT,
    "youtubeUrl" TEXT,
    "hasFacebookBusiness" BOOLEAN NOT NULL DEFAULT false,
    "hasInstagramBusiness" BOOLEAN NOT NULL DEFAULT false,
    "hasWhatsappBusiness" BOOLEAN NOT NULL DEFAULT false,
    "whatsappNumber" TEXT,
    "existingERP" TEXT,
    "existingPOS" TEXT,
    "existingEcommerce" TEXT,
    "techStackSignals" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hasWarehouse" BOOLEAN NOT NULL DEFAULT false,
    "warehouseCount" INTEGER,
    "hasDistributorNetwork" BOOLEAN NOT NULL DEFAULT false,
    "hasFieldSalesTeam" BOOLEAN NOT NULL DEFAULT false,
    "hasMultipleBranches" BOOLEAN NOT NULL DEFAULT false,
    "mainPhone" TEXT,
    "mainEmail" TEXT,
    "isSalesTaxRegistered" BOOLEAN NOT NULL DEFAULT false,
    "fbr_status" TEXT,
    "sourceUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "primarySource" TEXT,
    "sourceReliability" DOUBLE PRECISION,
    "firstDiscoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastResearchedAt" TIMESTAMP(3),
    "lastVerifiedAt" TIMESTAMP(3),
    "nextVerificationDue" TIMESTAMP(3),
    "sourcesLastChecked" JSONB NOT NULL DEFAULT '{}',
    "profileEmbedding" DOUBLE PRECISION[] NOT NULL DEFAULT ARRAY[]::DOUBLE PRECISION[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyMerge" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "mergedFromId" UUID NOT NULL,
    "mergedToId" UUID NOT NULL,
    "reason" TEXT,
    "confidence" DOUBLE PRECISION,
    "mergedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyMerge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionMaker" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "companyId" UUID NOT NULL,
    "fullName" TEXT,
    "normalizedName" TEXT,
    "jobTitle" TEXT,
    "department" TEXT,
    "seniority" TEXT,
    "linkedinUrl" TEXT,
    "linkedinId" TEXT,
    "businessEmail" TEXT,
    "emailStatus" "EmailStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "emailVerifiedAt" TIMESTAMP(3),
    "workPhone" TEXT,
    "businessMobile" TEXT,
    "whatsappBusiness" TEXT,
    "phoneSource" "PhoneSource" NOT NULL DEFAULT 'UNVERIFIED',
    "personStatus" "PersonStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "sourceUrl" TEXT,
    "sourceType" TEXT,
    "sourceReliability" DOUBLE PRECISION,
    "dateFound" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastVerifiedAt" TIMESTAMP(3),
    "nextVerificationDue" TIMESTAMP(3),
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DecisionMaker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "orgId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "campaignId" UUID,
    "primaryService" TEXT,
    "secondaryService" TEXT,
    "crossSellService" TEXT,
    "serviceOpportunities" JSONB NOT NULL DEFAULT '[]',
    "leadScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "leadCategory" "LeadCategory",
    "scoringBreakdown" JSONB NOT NULL DEFAULT '{}',
    "salesIntelligenceSummary" TEXT,
    "whyThisCompany" TEXT,
    "whatToSell" TEXT,
    "whoToContact" TEXT,
    "recommendedOpeningPitch" TEXT,
    "status" "LeadStatus" NOT NULL DEFAULT 'DISCOVERED',
    "reviewedAt" TIMESTAMP(3),
    "approvedById" UUID,
    "assignedToId" UUID,
    "assignedAt" TIMESTAMP(3),
    "lastContactedAt" TIMESTAMP(3),
    "nextFollowUpAt" TIMESTAMP(3),
    "firstDiscoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastResearchedAt" TIMESTAMP(3),
    "lastVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL,
    "companyId" UUID NOT NULL,
    "leadId" UUID,
    "service" TEXT,
    "signal" TEXT NOT NULL,
    "signalType" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceLayer" INTEGER,
    "sourceReliability" DOUBLE PRECISION,
    "rawText" TEXT,
    "dateFound" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadDecisionMaker" (
    "leadId" UUID NOT NULL,
    "decisionMakerId" UUID NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 1,
    "relevanceToService" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadDecisionMaker_pkey" PRIMARY KEY ("leadId","decisionMakerId")
);

-- CreateTable
CREATE TABLE "LeadNote" (
    "id" TEXT NOT NULL,
    "leadId" UUID NOT NULL,
    "userId" UUID,
    "noteType" "NoteType" NOT NULL DEFAULT 'GENERAL',
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "orgId" UUID NOT NULL,
    "userId" UUID,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "previousValue" JSONB,
    "newValue" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

-- CreateIndex
CREATE INDEX "User_orgId_idx" ON "User"("orgId");

-- CreateIndex
CREATE INDEX "User_passwordResetToken_idx" ON "User"("passwordResetToken");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_orgId_key" ON "User"("email", "orgId");

-- CreateIndex
CREATE INDEX "ServiceConfig_orgId_isActive_idx" ON "ServiceConfig"("orgId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceConfig_code_orgId_key" ON "ServiceConfig"("code", "orgId");

-- CreateIndex
CREATE INDEX "SourceConfig_orgId_layer_idx" ON "SourceConfig"("orgId", "layer");

-- CreateIndex
CREATE UNIQUE INDEX "SourceConfig_code_orgId_key" ON "SourceConfig"("code", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "ScoringConfig_orgId_key" ON "ScoringConfig"("orgId");

-- CreateIndex
CREATE INDEX "Campaign_orgId_status_idx" ON "Campaign"("orgId", "status");

-- CreateIndex
CREATE INDEX "Campaign_userId_idx" ON "Campaign"("userId");

-- CreateIndex
CREATE INDEX "AgentJobBatch_orgId_campaignId_idx" ON "AgentJobBatch"("orgId", "campaignId");

-- CreateIndex
CREATE INDEX "AgentJob_orgId_status_idx" ON "AgentJob"("orgId", "status");

-- CreateIndex
CREATE INDEX "AgentJob_batchId_idx" ON "AgentJob"("batchId");

-- CreateIndex
CREATE INDEX "AgentJob_companyId_idx" ON "AgentJob"("companyId");

-- CreateIndex
CREATE INDEX "Company_normalizedName_idx" ON "Company"("normalizedName");

-- CreateIndex
CREATE INDEX "Company_normalizedName_trgm_idx" ON "Company" USING GIN ("normalizedName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Company_orgId_city_idx" ON "Company"("orgId", "city");

-- CreateIndex
CREATE INDEX "Company_orgId_industry_idx" ON "Company"("orgId", "industry");

-- CreateIndex
CREATE UNIQUE INDEX "Company_domain_orgId_key" ON "Company"("domain", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "Company_ntn_orgId_key" ON "Company"("ntn", "orgId");

-- CreateIndex
CREATE INDEX "CompanyMerge_mergedFromId_idx" ON "CompanyMerge"("mergedFromId");

-- CreateIndex
CREATE INDEX "CompanyMerge_mergedToId_idx" ON "CompanyMerge"("mergedToId");

-- CreateIndex
CREATE INDEX "DecisionMaker_companyId_idx" ON "DecisionMaker"("companyId");

-- CreateIndex
CREATE INDEX "DecisionMaker_businessEmail_idx" ON "DecisionMaker"("businessEmail");

-- CreateIndex
CREATE INDEX "Lead_orgId_status_idx" ON "Lead"("orgId", "status");

-- CreateIndex
CREATE INDEX "Lead_orgId_leadCategory_idx" ON "Lead"("orgId", "leadCategory");

-- CreateIndex
CREATE INDEX "Lead_companyId_idx" ON "Lead"("companyId");

-- CreateIndex
CREATE INDEX "Lead_campaignId_idx" ON "Lead"("campaignId");

-- CreateIndex
CREATE INDEX "Lead_assignedToId_idx" ON "Lead"("assignedToId");

-- CreateIndex
CREATE INDEX "Evidence_companyId_idx" ON "Evidence"("companyId");

-- CreateIndex
CREATE INDEX "Evidence_leadId_idx" ON "Evidence"("leadId");

-- CreateIndex
CREATE INDEX "LeadDecisionMaker_decisionMakerId_idx" ON "LeadDecisionMaker"("decisionMakerId");

-- CreateIndex
CREATE INDEX "LeadNote_leadId_idx" ON "LeadNote"("leadId");

-- CreateIndex
CREATE INDEX "AuditLog_orgId_createdAt_idx" ON "AuditLog"("orgId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_userId_createdAt_idx" ON "AuditLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceConfig" ADD CONSTRAINT "ServiceConfig_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceConfig" ADD CONSTRAINT "SourceConfig_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentJobBatch" ADD CONSTRAINT "AgentJobBatch_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentJob" ADD CONSTRAINT "AgentJob_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "AgentJobBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentJob" ADD CONSTRAINT "AgentJob_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Company" ADD CONSTRAINT "Company_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMerge" ADD CONSTRAINT "CompanyMerge_mergedFromId_fkey" FOREIGN KEY ("mergedFromId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMerge" ADD CONSTRAINT "CompanyMerge_mergedToId_fkey" FOREIGN KEY ("mergedToId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionMaker" ADD CONSTRAINT "DecisionMaker_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadDecisionMaker" ADD CONSTRAINT "LeadDecisionMaker_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadDecisionMaker" ADD CONSTRAINT "LeadDecisionMaker_decisionMakerId_fkey" FOREIGN KEY ("decisionMakerId") REFERENCES "DecisionMaker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadNote" ADD CONSTRAINT "LeadNote_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadNote" ADD CONSTRAINT "LeadNote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;