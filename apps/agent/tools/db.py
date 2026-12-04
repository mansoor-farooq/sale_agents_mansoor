from __future__ import annotations

from contextlib import contextmanager
import json
from typing import Any, Iterator
from uuid import UUID, uuid4

import psycopg
from psycopg.rows import dict_row
import structlog

from config import settings
from models.enums import AgentStage, JobStatus
from tools.identity_matcher import build_pg_trgm_query, extract_domain, normalize_name

logger = structlog.get_logger()

DEFAULT_SCORING_CONFIG: dict[str, Any] = {
    "weights": {
        "serviceRelevance": 0.18,
        "businessFit": 0.14,
        "needEvidence": 0.20,
        "companyPotential": 0.12,
        "dmAvailability": 0.12,
        "contactAvailability": 0.10,
        "dataConfidence": 0.08,
        "freshness": 0.06,
    },
    "thresholds": {
        "hot": 80,
        "strong": 60,
        "potential": 40,
    },
}


def _new_cuid() -> str:
    return f"c{uuid4().hex[:24]}"


def _is_valid_uuid(value: str | None) -> bool:
    if not value:
        return False
    try:
        UUID(str(value))
        return True
    except (ValueError, TypeError):
        return False


class DatabaseClient:
    """PostgreSQL persistence layer aligned with Prisma schema (graceful when offline)."""

    def __init__(self, dsn: str | None = None) -> None:
        self.dsn = dsn or settings.DATABASE_URL

    @contextmanager
    def connection(self) -> Iterator[psycopg.Connection | None]:
        conn: psycopg.Connection | None = None
        try:
            conn = psycopg.connect(
                self.dsn,
                connect_timeout=2,
                row_factory=dict_row,
            )
        except Exception as exc:
            logger.debug("db_unavailable", error=str(exc))
            yield None
            return

        try:
            yield conn
            conn.commit()
        except Exception as exc:
            try:
                conn.rollback()
            except Exception:
                pass
            logger.debug("db_query_failed", error=str(exc))
        finally:
            try:
                conn.close()
            except Exception:
                pass

    def get_active_service_configs(self, org_id: str) -> list[dict[str, Any]]:
        if not _is_valid_uuid(org_id):
            return []
        with self.connection() as conn:
            if conn is None:
                return []
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT id, code, name, description, signals, "dmRoles", "qualificationRules", "sortOrder" '
                    'FROM "ServiceConfig" '
                    'WHERE "orgId" = %s::uuid AND "isActive" = true '
                    'ORDER BY "sortOrder" ASC',
                    (org_id,),
                )
                return list(cur.fetchall())

    def get_active_source_configs(self, org_id: str) -> list[dict[str, Any]]:
        if not _is_valid_uuid(org_id):
            return []
        with self.connection() as conn:
            if conn is None:
                return []
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT id, code, name, layer, "sourceType", "permissionStatus", '
                    '"healthStatus", "killSwitch", "reliabilityScore", "rateLimit", '
                    '"concurrencyLimit", "cadenceMinutes", "retryAfterAt", "circuitOpenUntil", "apiKeyRef" '
                    'FROM "SourceConfig" '
                    'WHERE "orgId" = %s::uuid AND "isActive" = true AND "killSwitch" = false '
                    'AND "permissionStatus" = \'APPROVED\' '
                    'AND "healthStatus" NOT IN (\'PAUSED_INCIDENT\', \'KILLED\') '
                    'AND ("retryAfterAt" IS NULL OR "retryAfterAt" <= NOW()) '
                    'AND ("circuitOpenUntil" IS NULL OR "circuitOpenUntil" <= NOW()) '
                    'ORDER BY layer ASC',
                    (org_id,),
                )
                return list(cur.fetchall())

    def get_scoring_config(self, org_id: str) -> dict[str, Any]:
        if not _is_valid_uuid(org_id):
            return dict(DEFAULT_SCORING_CONFIG)
        with self.connection() as conn:
            if conn is None:
                return dict(DEFAULT_SCORING_CONFIG)
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT weights, thresholds FROM "ScoringConfig" WHERE "orgId" = %s::uuid LIMIT 1',
                    (org_id,),
                )
                row = cur.fetchone()
                if not row:
                    return dict(DEFAULT_SCORING_CONFIG)
                return {
                    "weights": row.get("weights") or DEFAULT_SCORING_CONFIG["weights"],
                    "thresholds": row.get("thresholds") or DEFAULT_SCORING_CONFIG["thresholds"],
                }

    def get_existing_companies(self, org_id: str, limit: int = 500) -> list[dict[str, Any]]:
        if not _is_valid_uuid(org_id):
            return []
        with self.connection() as conn:
            if conn is None:
                return []
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT id, name, "normalizedName", domain, website, ntn, secp_id, city, area, '
                    'industry, "mainPhone", "mainEmail", "linkedinUrl", "facebookUrl", "instagramUrl", '
                    '"lastResearchedAt", "sourceUrls" '
                    'FROM "Company" WHERE "orgId" = %s::uuid ORDER BY "updatedAt" DESC LIMIT %s',
                    (org_id, limit),
                )
                return list(cur.fetchall())

    def find_similar_companies_trgm(
        self,
        org_id: str,
        company_name: str,
        threshold: float = 0.75,
    ) -> list[dict[str, Any]]:
        if not _is_valid_uuid(org_id):
            return []
        norm = normalize_name(company_name)
        if not norm:
            return []
        sql, thresh = build_pg_trgm_query(threshold)
        with self.connection() as conn:
            if conn is None:
                return []
            with conn.cursor() as cur:
                cur.execute(sql, (norm, org_id, norm, thresh))
                return list(cur.fetchall())

    def get_company_by_id(self, company_id: str) -> dict[str, Any] | None:
        if not _is_valid_uuid(company_id):
            return None
        with self.connection() as conn:
            if conn is None:
                return None
            with conn.cursor() as cur:
                cur.execute('SELECT * FROM "Company" WHERE id = %s::uuid LIMIT 1', (company_id,))
                return cur.fetchone()

    def ensure_job_batch(self, org_id: str, campaign_id: str, total_jobs: int = 0) -> str | None:
        if not (_is_valid_uuid(org_id) and _is_valid_uuid(campaign_id)):
            return None
        with self.connection() as conn:
            if conn is None:
                return None
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT id FROM "AgentJobBatch" '
                    'WHERE "campaignId" = %s::uuid AND "orgId" = %s::uuid '
                    'ORDER BY "createdAt" DESC LIMIT 1',
                    (campaign_id, org_id),
                )
                existing = cur.fetchone()
                if existing:
                    cur.execute(
                        'UPDATE "AgentJobBatch" SET status = %s::"JobStatus", "totalJobs" = GREATEST("totalJobs", %s), "updatedAt" = NOW() '
                        'WHERE id = %s',
                        (JobStatus.RUNNING.value, total_jobs, existing["id"]),
                    )
                    return str(existing["id"])
                batch_id = _new_cuid()
                cur.execute(
                    'INSERT INTO "AgentJobBatch" (id, "orgId", "campaignId", status, "totalJobs", "startedAt", "createdAt", "updatedAt") '
                    'VALUES (%s, %s::uuid, %s::uuid, %s::"JobStatus", %s, NOW(), NOW(), NOW())',
                    (batch_id, org_id, campaign_id, JobStatus.RUNNING.value, total_jobs),
                )
                return batch_id

    def upsert_agent_job(
        self,
        org_id: str,
        batch_id: str,
        company_id: str | None,
        current_stage: AgentStage,
        status: JobStatus,
        retry_count: int,
        stage_results: dict[str, Any],
        error_log: list[dict[str, Any]],
        job_id: str | None = None,
    ) -> str | None:
        if not _is_valid_uuid(org_id):
            return None
        safe_company_id = company_id if _is_valid_uuid(company_id) else None
        jid = job_id or _new_cuid()
        with self.connection() as conn:
            if conn is None:
                return None
            with conn.cursor() as cur:
                cur.execute(
                    'INSERT INTO "AgentJob" '
                    '(id, "orgId", "batchId", "companyId", "currentStage", status, "retryCount", "stageResults", "errorLog", "startedAt", "createdAt", "updatedAt") '
                    'VALUES (%s, %s::uuid, %s, %s::uuid, %s::"AgentStage", %s::"JobStatus", %s, %s::jsonb, %s::jsonb, NOW(), NOW(), NOW()) '
                    'ON CONFLICT (id) DO UPDATE SET '
                    '"companyId" = COALESCE(EXCLUDED."companyId", "AgentJob"."companyId"), '
                    '"currentStage" = EXCLUDED."currentStage", '
                    'status = EXCLUDED.status, '
                    '"retryCount" = EXCLUDED."retryCount", '
                    '"stageResults" = EXCLUDED."stageResults", '
                    '"errorLog" = EXCLUDED."errorLog", '
                    '"completedAt" = CASE WHEN EXCLUDED.status IN (\'COMPLETED\', \'FAILED\', \'FAILED_REVIEW_REQUIRED\', \'SKIPPED_DUPLICATE\') THEN NOW() ELSE "AgentJob"."completedAt" END, '
                    '"updatedAt" = NOW()',
                    (
                        jid,
                        org_id,
                        batch_id,
                        safe_company_id,
                        current_stage.value,
                        status.value,
                        retry_count,
                        json.dumps(stage_results, default=str),
                        json.dumps(error_log, default=str),
                    ),
                )
                return jid

    def update_job_batch_total(self, batch_id: str | None, total_jobs: int) -> None:
        if not batch_id:
            return
        with self.connection() as conn:
            if conn is None:
                return
            with conn.cursor() as cur:
                cur.execute(
                    'UPDATE "AgentJobBatch" SET "totalJobs" = GREATEST("totalJobs", %s), "updatedAt" = NOW() WHERE id = %s',
                    (max(0, int(total_jobs)), batch_id),
                )

    def upsert_company(self, org_id: str, company: dict[str, Any]) -> str | None:
        if not _is_valid_uuid(org_id):
            return company.get("id")
        name = company.get("name") or "Unknown Company"
        norm_name = company.get("normalized_name") or normalize_name(name)
        domain = company.get("domain") or extract_domain(company.get("website"))
        ntn = company.get("ntn")
        company_id = company.get("id")

        with self.connection() as conn:
            if conn is None:
                return company_id
            with conn.cursor() as cur:
                if not company_id and domain:
                    cur.execute(
                        'SELECT id FROM "Company" WHERE domain = %s AND "orgId" = %s::uuid LIMIT 1',
                        (domain, org_id),
                    )

                    row = cur.fetchone()
                    if row:
                        company_id = str(row["id"])
                if not company_id and ntn:
                    cur.execute(
                        'SELECT id FROM "Company" WHERE ntn = %s AND "orgId" = %s::uuid LIMIT 1',
                        (ntn, org_id),
                    )
                    row = cur.fetchone()
                    if row:
                        company_id = str(row["id"])

                cid = company_id or str(uuid4())
                source_urls = list(dict.fromkeys(company.get("source_urls") or ([company["source_url"]] if company.get("source_url") else [])))
                cur.execute(
                    'INSERT INTO "Company" ('
                    'id, "orgId", name, "normalizedName", domain, website, "hasWebsite", ntn, secp_id, '
                    'industry, "subIndustry", "businessType", "companySize", "estimatedEmployees", '
                    'products, brands, "branchCount", city, area, province, country, "fullAddress", '
                    '"websiteHasEcommerce", "linkedinUrl", "facebookUrl", "instagramUrl", '
                    '"hasFacebookBusiness", "hasInstagramBusiness", "hasWhatsappBusiness", "whatsappNumber", '
                    '"existingERP", "existingPOS", "existingEcommerce", "techStackSignals", '
                    '"hasWarehouse", "warehouseCount", "hasDistributorNetwork", "hasFieldSalesTeam", "hasMultipleBranches", '
                    '"mainPhone", "mainEmail", "isSalesTaxRegistered", fbr_status, "sourceUrls", "primarySource", "sourceReliability", '
                    '"lastResearchedAt", "sourcesLastChecked", "createdAt", "updatedAt"'
                    ') VALUES ('
                    '%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, '
                    '%s, %s, %s, %s, %s, '
                    '%s, %s, %s, %s, %s, %s, %s, %s, '
                    '%s, %s, %s, %s, '
                    '%s, %s, %s, %s, '
                    '%s, %s, %s, %s, '
                    '%s, %s, %s, %s, %s, '
                    '%s, %s, %s, %s, %s, %s, %s, '
                    'NOW(), %s::jsonb, NOW(), NOW()'
                    ') ON CONFLICT (id) DO UPDATE SET '
                    'name = EXCLUDED.name, '
                    '"normalizedName" = EXCLUDED."normalizedName", '
                    'domain = COALESCE(EXCLUDED.domain, "Company".domain), '
                    'website = COALESCE(EXCLUDED.website, "Company".website), '
                    '"hasWebsite" = EXCLUDED."hasWebsite", '
                    'ntn = COALESCE(EXCLUDED.ntn, "Company".ntn), '
                    'industry = COALESCE(EXCLUDED.industry, "Company".industry), '
                    'city = COALESCE(EXCLUDED.city, "Company".city), '
                    '"websiteHasEcommerce" = EXCLUDED."websiteHasEcommerce", '
                    '"hasFacebookBusiness" = EXCLUDED."hasFacebookBusiness", '
                    '"hasInstagramBusiness" = EXCLUDED."hasInstagramBusiness", '
                    '"hasWhatsappBusiness" = EXCLUDED."hasWhatsappBusiness", '
                    '"techStackSignals" = EXCLUDED."techStackSignals", '
                    '"mainPhone" = COALESCE(EXCLUDED."mainPhone", "Company"."mainPhone"), '
                    '"mainEmail" = COALESCE(EXCLUDED."mainEmail", "Company"."mainEmail"), '
                    '"isSalesTaxRegistered" = EXCLUDED."isSalesTaxRegistered", '
                    'fbr_status = COALESCE(EXCLUDED.fbr_status, "Company".fbr_status), '
                    '"sourceUrls" = EXCLUDED."sourceUrls", '
                    '"lastResearchedAt" = NOW(), '
                    '"sourcesLastChecked" = EXCLUDED."sourcesLastChecked", '
                    '"updatedAt" = NOW()',
                    (
                        cid,
                        org_id,
                        name,
                        norm_name,
                        domain,
                        company.get("website"),
                        bool(company.get("has_website") or company.get("website")),
                        ntn,
                        company.get("secp_id"),
                        company.get("industry"),
                        company.get("sub_industry"),
                        company.get("business_type"),
                        company.get("company_size"),
                        company.get("estimated_employees"),
                        list(company.get("products") or []),
                        list(company.get("brands") or []),
                        company.get("branch_count"),
                        company.get("city"),
                        company.get("area"),
                        company.get("province"),
                        company.get("country") or "Pakistan",
                        company.get("full_address"),
                        bool(company.get("website_has_ecommerce")),
                        company.get("linkedin_url"),
                        company.get("facebook_url"),
                        company.get("instagram_url"),
                        bool(company.get("has_facebook_business")),
                        bool(company.get("has_instagram_business")),
                        bool(company.get("has_whatsapp_business")),
                        company.get("whatsapp_number"),
                        company.get("existing_erp"),
                        company.get("existing_pos"),
                        company.get("existing_ecommerce"),
                        list(company.get("tech_stack_signals") or []),
                        bool(company.get("has_warehouse")),
                        company.get("warehouse_count"),
                        bool(company.get("has_distributor_network")),
                        bool(company.get("has_field_sales_team")),
                        bool(company.get("has_multiple_branches")),
                        company.get("main_phone"),
                        company.get("main_email"),
                        bool(company.get("is_sales_tax_registered")),
                        company.get("fbr_status"),
                        source_urls,
                        company.get("primary_source"),
                        company.get("source_reliability"),
                        json.dumps(company.get("sources_last_checked") or {}, default=str),
                    ),
                )
                return cid

    def persist_lead_bundle(
        self,
        org_id: str,
        campaign_id: str | None,
        company_id: str,
        lead: dict[str, Any],
        sales_intel: dict[str, Any],
        decision_makers: list[dict[str, Any]],
        evidences: list[dict[str, Any]],
    ) -> str | None:
        if not (_is_valid_uuid(org_id) and _is_valid_uuid(company_id)):
            return None
        safe_campaign_id = campaign_id if _is_valid_uuid(campaign_id) else None
        with self.connection() as conn:
            if conn is None:
                return None
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT id FROM "Lead" WHERE "orgId" = %s::uuid AND "companyId" = %s::uuid AND ("campaignId" IS NOT DISTINCT FROM %s::uuid) LIMIT 1',
                    (org_id, company_id, safe_campaign_id),
                )
                existing_lead = cur.fetchone()
                lead_id = str(existing_lead["id"]) if existing_lead else str(uuid4())

                cur.execute(
                    'INSERT INTO "Lead" ('
                    'id, "orgId", "companyId", "campaignId", "primaryService", "secondaryService", "crossSellService", '
                    '"serviceOpportunities", "leadScore", "leadCategory", "scoringBreakdown", '
                    '"salesIntelligenceSummary", "whyThisCompany", "whatToSell", "whoToContact", "recommendedOpeningPitch", '
                    'status, "lastResearchedAt", "createdAt", "updatedAt"'
                    ') VALUES ('
                    '%s::uuid, %s::uuid, %s::uuid, %s::uuid, %s, %s, %s, '
                    '%s::jsonb, %s, %s::"LeadCategory", %s::jsonb, '
                    '%s, %s, %s, %s, %s, '
                    '%s::"LeadStatus", NOW(), NOW(), NOW()'
                    ') ON CONFLICT (id) DO UPDATE SET '
                    '"primaryService" = EXCLUDED."primaryService", '
                    '"secondaryService" = EXCLUDED."secondaryService", '
                    '"crossSellService" = EXCLUDED."crossSellService", '
                    '"serviceOpportunities" = EXCLUDED."serviceOpportunities", '
                    '"leadScore" = EXCLUDED."leadScore", '
                    '"leadCategory" = EXCLUDED."leadCategory", '
                    '"scoringBreakdown" = EXCLUDED."scoringBreakdown", '
                    '"salesIntelligenceSummary" = EXCLUDED."salesIntelligenceSummary", '
                    '"whyThisCompany" = EXCLUDED."whyThisCompany", '
                    '"whatToSell" = EXCLUDED."whatToSell", '
                    '"whoToContact" = EXCLUDED."whoToContact", '
                    '"recommendedOpeningPitch" = EXCLUDED."recommendedOpeningPitch", '
                    'status = EXCLUDED.status, '
                    '"lastResearchedAt" = NOW(), '
                    '"updatedAt" = NOW()',
                    (
                        lead_id,
                        org_id,
                        company_id,
                        safe_campaign_id,
                        lead.get("primary_service"),
                        lead.get("secondary_service"),
                        lead.get("cross_sell_service"),
                        json.dumps(lead.get("service_opportunities") or [], default=str),
                        float(lead.get("lead_score") or 0.0),
                        lead.get("lead_category") or "LOW_PRIORITY",
                        json.dumps(lead.get("scoring_breakdown") or {}, default=str),
                        sales_intel.get("salesIntelligenceSummary"),
                        sales_intel.get("whyThisCompany"),
                        sales_intel.get("whatToSell"),
                        sales_intel.get("whoToContact"),
                        sales_intel.get("recommendedOpeningPitch"),
                        lead.get("status") or "QUALIFIED",
                    ),
                )

                for dm in decision_makers:
                    if not dm.get("source_url"):
                        continue
                    dm_id = str(uuid4())
                    cur.execute(
                        'INSERT INTO "DecisionMaker" ('
                        'id, "companyId", "fullName", "normalizedName", "jobTitle", department, seniority, '
                        '"linkedinUrl", "businessEmail", "emailStatus", "workPhone", "businessMobile", "whatsappBusiness", '
                        '"phoneSource", "personStatus", "sourceUrl", "sourceType", "sourceReliability", "confidenceScore", '
                        '"createdAt", "updatedAt"'
                        ') VALUES ('
                        '%s::uuid, %s::uuid, %s, %s, %s, %s, %s, '
                        '%s, %s, %s::"EmailStatus", %s, %s, %s, '
                        '%s::"PhoneSource", %s::"PersonStatus", %s, %s, %s, %s, '
                        'NOW(), NOW()'
                        ')',
                        (
                            dm_id,
                            company_id,
                            dm.get("full_name"),
                            dm.get("normalized_name"),
                            dm.get("job_title"),
                            dm.get("department"),
                            dm.get("seniority"),
                            dm.get("linkedin_url"),
                            dm.get("business_email"),
                            dm.get("email_status") or "UNVERIFIED",
                            dm.get("work_phone"),
                            dm.get("business_mobile"),
                            dm.get("whatsapp_business"),
                            dm.get("phone_source") or "UNVERIFIED",
                            dm.get("person_status") or "UNVERIFIED",
                            dm["source_url"],
                            dm.get("source_type"),
                            dm.get("source_reliability"),
                            float(dm.get("confidence_score") or 0.5),
                        ),
                    )
                    cur.execute(
                        'INSERT INTO "LeadDecisionMaker" ("leadId", "decisionMakerId", priority, "relevanceToService", "createdAt") '
                        'VALUES (%s::uuid, %s::uuid, %s, %s, NOW()) '
                        'ON CONFLICT ("leadId", "decisionMakerId") DO NOTHING',
                        (lead_id, dm_id, int(dm.get("priority") or 1), dm.get("relevance_to_service")),
                    )

                for ev in evidences:
                    if not ev.get("source_url"):
                        continue
                    cur.execute(
                        'INSERT INTO "Evidence" ('
                        'id, "companyId", "leadId", service, signal, "signalType", "sourceUrl", "sourceType", '
                        '"sourceLayer", "sourceReliability", "rawText", "dateFound", "isVerified", "createdAt"'
                        ') VALUES ('
                        '%s, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, '
                        '%s, %s, %s, NOW(), %s, NOW()'
                        ')',
                        (
                            _new_cuid(),
                            company_id,
                            lead_id,
                            ev.get("service"),
                            ev.get("signal") or "Observed signal",
                            ev.get("signal_type") or "GENERAL",
                            ev["source_url"],
                            ev.get("source_type") or "LAYER_E_SEARCH",
                            ev.get("source_layer"),
                            ev.get("source_reliability"),
                            ev.get("raw_text"),
                            bool(ev.get("is_verified", False)),
                        ),
                    )
                    cur.execute(
                        'INSERT INTO "CompanySignal" ('
                        'id, "orgId", "companyId", "signalCategory", title, summary, "sourceCode", '
                        '"evidenceUrl", confidence, "observedAt", "expiresAt", "isVerified", "createdAt"'
                        ') VALUES ('
                        '%s, %s::uuid, %s::uuid, %s, %s, %s, %s, '
                        '%s, %s, NOW(), NOW() + INTERVAL \'90 days\', %s, NOW()'
                        ')',
                        (
                            _new_cuid(),
                            org_id,
                            company_id,
                            ev.get("signal_type") or "GENERAL",
                            (ev.get("signal") or "Observed signal")[:200],
                            ev.get("raw_text"),
                            ev.get("source_type") or "LAYER_E_SEARCH",
                            ev["source_url"],
                            float(ev.get("source_reliability") or 0.75),
                            bool(ev.get("is_verified", False)),
                        ),
                    )
                return lead_id

    def get_campaign_status(self, campaign_id: str | None) -> str | None:
        if not _is_valid_uuid(campaign_id):
            return None
        with self.connection() as conn:
            if conn is None:
                return None
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT status::text AS status FROM "Campaign" WHERE id = %s::uuid LIMIT 1',
                    (campaign_id,),
                )
                row = cur.fetchone()
                return row["status"] if row else None

    def update_campaign_counts(
        self,
        campaign_id: str,
        discovered: int = 0,
        researched: int = 0,
        qualified: int = 0,
        failed: int = 0,
        status: str | None = None,
        batch_id: str | None = None,
    ) -> None:
        if not _is_valid_uuid(campaign_id):
            return
        with self.connection() as conn:
            if conn is None:
                return
            with conn.cursor() as cur:
                if status:
                    cur.execute(
                        'UPDATE "Campaign" SET '
                        '"totalDiscovered" = %s, "totalResearched" = %s, "totalQualified" = %s, "totalFailed" = %s, '
                        'status = %s::"CampaignStatus", '
                        '"completedAt" = CASE WHEN %s IN (\'COMPLETED\', \'FAILED\', \'CANCELLED\') THEN NOW() ELSE "completedAt" END, '
                        '"updatedAt" = NOW() '
                        'WHERE id = %s::uuid',
                        (discovered, researched, qualified, failed, status, status, campaign_id),
                    )
                else:
                    cur.execute(
                        'UPDATE "Campaign" SET '
                        '"totalDiscovered" = %s, "totalResearched" = %s, "totalQualified" = %s, "totalFailed" = %s, "updatedAt" = NOW() '
                        'WHERE id = %s::uuid',
                        (discovered, researched, qualified, failed, campaign_id),
                    )
                if batch_id and status in ("COMPLETED", "FAILED"):
                    batch_status = JobStatus.COMPLETED.value if status == "COMPLETED" else JobStatus.FAILED.value
                    cur.execute(
                        'UPDATE "AgentJobBatch" SET status = %s::"JobStatus", "completedJobs" = %s, "failedJobs" = %s, "completedAt" = NOW(), "updatedAt" = NOW() WHERE id = %s',
                        (batch_status, researched, failed, batch_id),
                    )
