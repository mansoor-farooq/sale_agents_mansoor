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
from tools.identity_matcher import (
    build_pg_trgm_query,
    extract_domain,
    identity_domain,
    names_compatible,
    normalize_name,
)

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


class DatabaseError(RuntimeError):
    """The database could not be reached or rejected a statement."""


def _is_missing_evidence_table(exc: Exception) -> bool:
    """Recognize an old local schema without hiding unrelated DB failures."""
    sqlstate = getattr(exc, "sqlstate", None)
    if sqlstate == "42P01":
        return True
    message = str(exc).lower()
    return 'relation "sourcedocument" does not exist' in message or 'relation "claim" does not exist' in message


# Statuses the pipeline sets itself. Anything else was set by a person and survives reruns.
MACHINE_LEAD_STATUSES = ("DISCOVERED", "RESEARCHING", "QUALIFIED", "NEEDS_REVIEW")


class DatabaseClient:
    """PostgreSQL persistence layer aligned with Prisma schema.

    Failures raise DatabaseError: an unreachable database must not look like an empty one.
    """

    def __init__(self, dsn: str | None = None) -> None:
        self.dsn = dsn or settings.DATABASE_URL

    @contextmanager
    def connection(self) -> Iterator[psycopg.Connection | None]:
        try:
            conn = psycopg.connect(
                self.dsn,
                connect_timeout=2,
                row_factory=dict_row,
            )
        except Exception as exc:
            logger.warning("db_unavailable", error=type(exc).__name__)
            raise DatabaseError("Database is unavailable") from exc

        try:
            yield conn
            conn.commit()
        except Exception as exc:
            try:
                conn.rollback()
            except Exception:
                pass
            logger.warning("db_query_failed", error=str(exc))
            raise DatabaseError(f"Database statement failed: {type(exc).__name__}") from exc
        finally:
            try:
                conn.close()
            except Exception:
                pass

    def get_active_service_configs(self, org_id: str) -> list[dict[str, Any]]:
        if not _is_valid_uuid(org_id):
            return []
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT id, code, name, description, signals, "dmRoles", "qualificationRules", "sortOrder" '
                    'FROM "ServiceConfig" '
                    'WHERE "orgId" = %s::uuid AND "isActive" = true '
                    'ORDER BY "sortOrder" ASC',
                    (org_id,),
                )
                return list(cur.fetchall())

    def get_source_configs(self, org_id: str) -> list[dict[str, Any]] | None:
        """All of the tenant's source rows, including disabled and killed ones.

        The runtime guard needs the blocked rows: a row that is filtered out here
        looks unconfigured. Returns None when the registry cannot be read.
        """
        if not _is_valid_uuid(org_id):
            return []
        try:
            with self.connection() as conn:
                if conn is None:
                    return None
                with conn.cursor() as cur:
                    cur.execute(
                        'SELECT id, code, name, layer, "sourceType", "isActive", "permissionStatus", '
                        '"healthStatus", "killSwitch", "reliabilityScore", "rateLimit", '
                        '"concurrencyLimit", "cadenceMinutes", "retryAfterAt", "circuitOpenUntil", "apiKeyRef" '
                        'FROM "SourceConfig" '
                        'WHERE "orgId" = %s::uuid '
                        'ORDER BY layer ASC',
                        (org_id,),
                    )
                    return list(cur.fetchall())
        except DatabaseError:
            return None

    def get_scoring_config(self, org_id: str) -> dict[str, Any]:
        if not _is_valid_uuid(org_id):
            return dict(DEFAULT_SCORING_CONFIG)
        with self.connection() as conn:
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
            with conn.cursor() as cur:
                cur.execute(sql, (norm, org_id, norm, thresh))
                return list(cur.fetchall())

    def get_company_by_id(self, company_id: str) -> dict[str, Any] | None:
        if not _is_valid_uuid(company_id):
            return None
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute('SELECT * FROM "Company" WHERE id = %s::uuid LIMIT 1', (company_id,))
                return cur.fetchone()

    def get_lead_enrichment_context(self, org_id: str, lead_id: str) -> dict[str, Any] | None:
        """Load only a lead and company that belong to the supplied organization."""
        if not (_is_valid_uuid(org_id) and _is_valid_uuid(lead_id)):
            return None
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT l.id AS "leadId", l."orgId", l."companyId", l."assignedToId", '
                    'c.name, c."normalizedName", c.domain, c.website, c.industry, c.city, '
                    'c."mainPhone", c."mainEmail", c."whatsappNumber", c."sourceUrls", c."primarySource" '
                    'FROM "Lead" l JOIN "Company" c ON c.id = l."companyId" AND c."orgId" = l."orgId" '
                    'WHERE l.id = %s::uuid AND l."orgId" = %s::uuid LIMIT 1',
                    (lead_id, org_id),
                )
                return cur.fetchone()

    def persist_lead_enrichment(
        self,
        org_id: str,
        lead_id: str,
        company_id: str,
        company: dict[str, Any],
        decision_makers: list[dict[str, Any]],
    ) -> None:
        """Persist source-backed contacts onto the same lead without changing its score/status."""
        if not all(_is_valid_uuid(value) for value in (org_id, lead_id, company_id)):
            raise ValueError("Valid org, lead, and company IDs are required")
        source_urls = list(dict.fromkeys(url for url in (company.get("source_urls") or []) if url))
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    'SELECT l.id FROM "Lead" l JOIN "Company" c ON c.id = l."companyId" AND c."orgId" = l."orgId" '
                    'WHERE l.id = %s::uuid AND l."orgId" = %s::uuid AND l."companyId" = %s::uuid FOR UPDATE OF l',
                    (lead_id, org_id, company_id),
                )
                if not cur.fetchone():
                    raise ValueError("Lead enrichment context no longer matches")
                cur.execute(
                    'UPDATE "Company" SET "mainEmail" = COALESCE("mainEmail", %s), '
                    '"mainPhone" = COALESCE("mainPhone", %s), '
                    '"sourceUrls" = ARRAY(SELECT DISTINCT unnest(COALESCE("sourceUrls", ARRAY[]::text[]) || %s::text[])), '
                    '"lastResearchedAt" = NOW(), "updatedAt" = NOW() '
                    'WHERE id = %s::uuid AND "orgId" = %s::uuid',
                    (company.get("main_email"), company.get("main_phone"), source_urls, company_id, org_id),
                )
                for dm in decision_makers:
                    full_name = (dm.get("full_name") or "").strip()
                    source_url = (dm.get("source_url") or "").strip()
                    if not full_name or not source_url:
                        continue
                    cur.execute(
                        'SELECT id FROM "DecisionMaker" WHERE "companyId" = %s::uuid AND '
                        '((%s::text IS NOT NULL AND lower("businessEmail") = lower(%s::text)) OR '
                        '(lower("fullName") = lower(%s) AND "sourceUrl" = %s)) LIMIT 1',
                        (company_id, dm.get("business_email"), dm.get("business_email"), full_name, source_url),
                    )
                    existing = cur.fetchone()
                    if existing:
                        dm_id = str(existing["id"])
                    else:
                        dm_id = str(uuid4())
                        cur.execute(
                            'INSERT INTO "DecisionMaker" ('
                            'id, "companyId", "fullName", "normalizedName", "jobTitle", "businessEmail", "emailStatus", '
                            '"workPhone", "businessMobile", "whatsappBusiness", "phoneSource", "personStatus", "sourceUrl", '
                            '"sourceType", "sourceReliability", "confidenceScore", "createdAt", "updatedAt") '
                            'VALUES (%s::uuid, %s::uuid, %s, %s, %s, %s, %s::"EmailStatus", %s, %s, %s, '
                            '%s::"PhoneSource", %s::"PersonStatus", %s, %s, %s, %s, NOW(), NOW())',
                            (dm_id, company_id, full_name, dm.get("normalized_name"), dm.get("job_title"),
                             dm.get("business_email"), dm.get("email_status") or "UNVERIFIED", dm.get("work_phone"),
                             dm.get("business_mobile"), dm.get("whatsapp_business"), dm.get("phone_source") or "UNVERIFIED",
                             dm.get("person_status") or "PROBABLE_MATCH", source_url, dm.get("source_type") or "LAYER_G_WEBSITE",
                             dm.get("source_reliability"), float(dm.get("confidence_score") or 0.5)),
                        )
                    cur.execute(
                        'INSERT INTO "LeadDecisionMaker" ("leadId", "decisionMakerId", priority, "relevanceToService", "createdAt") '
                        'SELECT %s::uuid, %s::uuid, %s, NULL, NOW() WHERE EXISTS '
                        '(SELECT 1 FROM "Lead" WHERE id = %s::uuid AND "orgId" = %s::uuid AND "companyId" = %s::uuid) '
                        'ON CONFLICT ("leadId", "decisionMakerId") DO NOTHING',
                        (lead_id, dm_id, int(dm.get("priority") or 1), lead_id, org_id, company_id),
                    )

    def ensure_job_batch(self, org_id: str, campaign_id: str, total_jobs: int = 0) -> str | None:
        if not (_is_valid_uuid(org_id) and _is_valid_uuid(campaign_id)):
            return None
        with self.connection() as conn:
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
            with conn.cursor() as cur:
                if not company_id and identity_domain(domain):
                    cur.execute(
                        'SELECT id, name FROM "Company" WHERE domain = %s AND "orgId" = %s::uuid LIMIT 1',
                        (domain, org_id),
                    )

                    row = cur.fetchone()
                    if row and names_compatible(name, row.get("name"), domain):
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
                complete = bool(company.get("_research_complete", True))

                def flag(column: str) -> str:
                    """A full refresh replaces a yes/no fact; otherwise a stored yes is kept."""
                    new = f'EXCLUDED."{column}"'
                    value = new if complete else f'("Company"."{column}" OR {new})'
                    return f'"{column}" = {value}, '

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
                    f"{'NOW()' if complete else 'NULL'}, %s::jsonb, NOW(), NOW()"
                    ') ON CONFLICT (id) DO UPDATE SET '
                    'name = EXCLUDED.name, '
                    '"normalizedName" = EXCLUDED."normalizedName", '
                    'domain = COALESCE(EXCLUDED.domain, "Company".domain), '
                    'website = COALESCE(EXCLUDED.website, "Company".website), '
                    f'{flag("hasWebsite")}'
                    'ntn = COALESCE(EXCLUDED.ntn, "Company".ntn), '
                    'industry = COALESCE(EXCLUDED.industry, "Company".industry), '
                    '"subIndustry" = COALESCE(EXCLUDED."subIndustry", "Company"."subIndustry"), '
                    '"businessType" = COALESCE(EXCLUDED."businessType", "Company"."businessType"), '
                    '"companySize" = COALESCE(EXCLUDED."companySize", "Company"."companySize"), '
                    '"estimatedEmployees" = COALESCE(EXCLUDED."estimatedEmployees", "Company"."estimatedEmployees"), '
                    'products = CASE WHEN cardinality(EXCLUDED.products) > 0 THEN EXCLUDED.products ELSE "Company".products END, '
                    'brands = CASE WHEN cardinality(EXCLUDED.brands) > 0 THEN EXCLUDED.brands ELSE "Company".brands END, '
                    '"branchCount" = COALESCE(EXCLUDED."branchCount", "Company"."branchCount"), '
                    'city = COALESCE(EXCLUDED.city, "Company".city), '
                    'area = COALESCE(EXCLUDED.area, "Company".area), '
                    'province = COALESCE(EXCLUDED.province, "Company".province), '
                    'country = COALESCE(EXCLUDED.country, "Company".country), '
                    '"fullAddress" = COALESCE(EXCLUDED."fullAddress", "Company"."fullAddress"), '
                    f'{flag("websiteHasEcommerce")}'
                    '"linkedinUrl" = COALESCE(EXCLUDED."linkedinUrl", "Company"."linkedinUrl"), '
                    '"facebookUrl" = COALESCE(EXCLUDED."facebookUrl", "Company"."facebookUrl"), '
                    '"instagramUrl" = COALESCE(EXCLUDED."instagramUrl", "Company"."instagramUrl"), '
                    f'{flag("hasFacebookBusiness")}'
                    f'{flag("hasInstagramBusiness")}'
                    f'{flag("hasWhatsappBusiness")}'
                    '"whatsappNumber" = COALESCE(EXCLUDED."whatsappNumber", "Company"."whatsappNumber"), '
                    '"existingERP" = COALESCE(EXCLUDED."existingERP", "Company"."existingERP"), '
                    '"existingPOS" = COALESCE(EXCLUDED."existingPOS", "Company"."existingPOS"), '
                    '"existingEcommerce" = COALESCE(EXCLUDED."existingEcommerce", "Company"."existingEcommerce"), '
                    '"techStackSignals" = CASE WHEN cardinality(EXCLUDED."techStackSignals") > 0 '
                    'THEN EXCLUDED."techStackSignals" ELSE "Company"."techStackSignals" END, '
                    f'{flag("hasWarehouse")}'
                    '"warehouseCount" = COALESCE(EXCLUDED."warehouseCount", "Company"."warehouseCount"), '
                    f'{flag("hasDistributorNetwork")}'
                    f'{flag("hasFieldSalesTeam")}'
                    f'{flag("hasMultipleBranches")}'
                    '"mainPhone" = COALESCE(EXCLUDED."mainPhone", "Company"."mainPhone"), '
                    '"mainEmail" = COALESCE(EXCLUDED."mainEmail", "Company"."mainEmail"), '
                    f'{flag("isSalesTaxRegistered")}'
                    'fbr_status = COALESCE(EXCLUDED.fbr_status, "Company".fbr_status), '
                    '"sourceUrls" = EXCLUDED."sourceUrls", '
                    + ('"lastResearchedAt" = NOW(), "sourcesLastChecked" = EXCLUDED."sourcesLastChecked", ' if complete else "") +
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

                raw_data = company.get("raw_data") or {}
                source_rows = raw_data.get("evidence_sources") if isinstance(raw_data, dict) else []
                claim_rows = raw_data.get("evidence_claims") if isinstance(raw_data, dict) else []
                source_ids: set[str] = set()
                if isinstance(source_rows, list) or isinstance(claim_rows, list):
                    try:
                        cur.execute("SAVEPOINT evidence_persistence")
                        if isinstance(source_rows, list):
                            for source in source_rows:
                                if not isinstance(source, dict) or source.get("org_id") != org_id:
                                    continue
                                required = ("id", "url", "content_hash", "retrieved_at")
                                if any(not source.get(key) for key in required):
                                    continue
                                source_ids.add(str(source["id"]))
                                cur.execute(
                                    'INSERT INTO "SourceDocument" ("id", "orgId", "companyId", "url", "contentHash", "retrievedAt", "observedAt", "createdAt") '
                                    'VALUES (%s, %s::uuid, %s::uuid, %s, %s, %s, %s, NOW()) '
                                    'ON CONFLICT ("id") DO UPDATE SET "orgId" = EXCLUDED."orgId", "companyId" = EXCLUDED."companyId", '
                                    '"url" = EXCLUDED."url", "contentHash" = EXCLUDED."contentHash", "retrievedAt" = EXCLUDED."retrievedAt", '
                                    '"observedAt" = EXCLUDED."observedAt"',
                                    (str(source["id"]), org_id, cid, source["url"], source["content_hash"],
                                     source["retrieved_at"], source.get("observed_at")),
                                )

                        if isinstance(claim_rows, list):
                            for claim in claim_rows:
                                if not isinstance(claim, dict) or claim.get("org_id") != org_id:
                                    continue
                                required = ("id", "source_document_id", "field", "value", "excerpt", "basis",
                                            "source_url", "source_content_hash", "retrieved_at", "status",
                                            "verification_method", "reason")
                                if any(not claim.get(key) for key in required) or claim["source_document_id"] not in source_ids:
                                    continue
                                cur.execute(
                                    'INSERT INTO "Claim" ("id", "orgId", "companyId", "subjectId", "subjectType", "field", "value", '
                                    '"sourceDocumentId", "excerpt", "basis", "sourceUrl", "sourceContentHash", "retrievedAt", "observedAt", '
                                    '"validUntil", "status", "verificationMethod", "reason", "createdAt") '
                                    'VALUES (%s, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW()) '
                                    'ON CONFLICT ("id") DO UPDATE SET "orgId" = EXCLUDED."orgId", "companyId" = EXCLUDED."companyId", '
                                    '"subjectId" = EXCLUDED."subjectId", "subjectType" = EXCLUDED."subjectType", "field" = EXCLUDED."field", '
                                    '"value" = EXCLUDED."value", "sourceDocumentId" = EXCLUDED."sourceDocumentId", "excerpt" = EXCLUDED."excerpt", '
                                    '"basis" = EXCLUDED."basis", "sourceUrl" = EXCLUDED."sourceUrl", "sourceContentHash" = EXCLUDED."sourceContentHash", '
                                    '"retrievedAt" = EXCLUDED."retrievedAt", "observedAt" = EXCLUDED."observedAt", "validUntil" = EXCLUDED."validUntil", '
                                    '"status" = EXCLUDED."status", "verificationMethod" = EXCLUDED."verificationMethod", "reason" = EXCLUDED."reason"',
                                    (str(claim["id"]), org_id, cid, str(claim.get("subject_id") or cid),
                                     claim.get("subject_type") or "COMPANY", claim["field"], str(claim["value"]),
                                     claim["source_document_id"], claim["excerpt"], claim["basis"], claim["source_url"],
                                     claim["source_content_hash"], claim["retrieved_at"], claim.get("observed_at"),
                                     claim.get("valid_until"), claim["status"], claim["verification_method"], claim["reason"]),
                                )
                        cur.execute("RELEASE SAVEPOINT evidence_persistence")
                    except Exception as exc:
                        if not _is_missing_evidence_table(exc):
                            raise
                        try:
                            cur.execute("ROLLBACK TO SAVEPOINT evidence_persistence")
                            cur.execute("RELEASE SAVEPOINT evidence_persistence")
                        except Exception:
                            pass
                        company.setdefault("_persistence_warnings", []).append(
                            "Evidence claim tables unavailable (apply migration 0012_claims_evidence); "
                            "validated claims retained only in lead metadata"
                        )
                        logger.warning("evidence_tables_unavailable", company_id=cid)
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
        scoring_breakdown = dict(lead.get("scoring_breakdown") or {})
        shadow = (lead.get("metadata") or {}).get("evidenceShadow")
        if shadow is not None:
            scoring_breakdown["_evidenceShadow"] = shadow
        with self.connection() as conn:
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
                    'status = CASE WHEN "Lead".status::text = ANY(%s) THEN EXCLUDED.status ELSE "Lead".status END, '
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
                        json.dumps(scoring_breakdown, default=str),
                        sales_intel.get("salesIntelligenceSummary"),
                        sales_intel.get("whyThisCompany"),
                        sales_intel.get("whatToSell"),
                        sales_intel.get("whoToContact"),
                        sales_intel.get("recommendedOpeningPitch"),
                        lead.get("status") or "QUALIFIED",
                        list(MACHINE_LEAD_STATUSES),
                    ),
                )

                for dm in decision_makers:
                    # A company route is useful for outreach, but it is not a person.
                    # Never persist unnamed fallback routes as DecisionMaker rows.
                    if not dm.get("source_url") or not (dm.get("full_name") or "").strip():
                        continue
                    # The same person on a rerun: same mailbox, or same name from the same page.
                    cur.execute(
                        'SELECT id FROM "DecisionMaker" WHERE "companyId" = %s::uuid AND ('
                        '(%s::text IS NOT NULL AND lower("businessEmail") = lower(%s::text)) '
                        'OR (lower("fullName") = lower(%s) AND "sourceUrl" = %s)) LIMIT 1',
                        (company_id, dm.get("business_email"), dm.get("business_email"), dm["full_name"], dm["source_url"]),
                    )
                    existing_dm = cur.fetchone()
                    if existing_dm:
                        cur.execute(
                            'INSERT INTO "LeadDecisionMaker" ("leadId", "decisionMakerId", priority, "relevanceToService", "createdAt") '
                            'VALUES (%s::uuid, %s::uuid, %s, %s, NOW()) '
                            'ON CONFLICT ("leadId", "decisionMakerId") DO NOTHING',
                            (lead_id, str(existing_dm["id"]), int(dm.get("priority") or 1), dm.get("relevance_to_service")),
                        )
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
                        'SELECT 1 FROM "Evidence" WHERE "leadId" = %s::uuid AND "sourceUrl" = %s AND signal = %s LIMIT 1',
                        (lead_id, ev["source_url"], ev.get("signal") or "Observed signal"),
                    )
                    if cur.fetchone():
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
            with conn.cursor() as cur:
                if status:
                    cur.execute(
                        'UPDATE "Campaign" SET '
                        '"totalDiscovered" = %s, "totalResearched" = %s, "totalQualified" = %s, "totalFailed" = %s, '
                        'status = CASE WHEN status::text IN (\'PAUSED\', \'CANCELLED\') THEN status ELSE %s::"CampaignStatus" END, '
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
