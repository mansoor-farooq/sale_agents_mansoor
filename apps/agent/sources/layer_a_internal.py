from __future__ import annotations

from typing import Any

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.db import DatabaseClient
from tools.identity_matcher import normalize_name, similarity_ratio


class InternalDBSource(BaseSource):
    """Layer A (Layer 1): InfoTech PostgreSQL internal company & cross-sell lookup."""

    code = "LAYER_A_INTERNAL"
    name = "Internal CRM & Historical Knowledge Graph"
    layer = 1
    reliability = 0.95

    def __init__(self, db: DatabaseClient | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.db = db or DatabaseClient()

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        org_id = query_params.get("org_id")
        if not org_id:
            return []

        industry = (query_params.get("industry") or "").strip().lower()
        city = (query_params.get("city") or "").strip().lower()
        seed_name = (query_params.get("company_name") or query_params.get("similar_to") or "").strip()
        limit = int(query_params.get("limit") or 20)

        rows = self.db.get_existing_companies(org_id=org_id, limit=200)
        results: list[RawCompany] = []

        for row in rows:
            row_ind = str(row.get("industry") or "").lower()
            row_city = str(row.get("city") or "").lower()
            if industry and industry not in row_ind:
                continue
            if city and city not in row_city:
                continue
            if seed_name and similarity_ratio(seed_name, row.get("name")) < 0.35 and (
                not industry or industry not in row_ind
            ):
                continue

            source_urls = list(row.get("sourceUrls") or [])
            primary_url = row.get("website") or (source_urls[0] if source_urls else f"internal://company/{row['id']}")
            results.append(
                RawCompany(
                    id=str(row["id"]),
                    name=row["name"],
                    normalized_name=row.get("normalizedName") or normalize_name(row["name"]),
                    domain=row.get("domain"),
                    website=row.get("website"),
                    ntn=row.get("ntn"),
                    secp_id=row.get("secp_id"),
                    industry=row.get("industry"),
                    city=row.get("city"),
                    area=row.get("area"),
                    main_phone=row.get("mainPhone"),
                    main_email=row.get("mainEmail"),
                    linkedin_url=row.get("linkedinUrl"),
                    facebook_url=row.get("facebookUrl"),
                    instagram_url=row.get("instagramUrl"),
                    primary_source=self.code,
                    source_url=primary_url,
                    source_urls=source_urls or [primary_url],
                    source_reliability=self.reliability,
                    raw_data={"internal_company_id": str(row["id"])},
                )
            )
            if len(results) >= limit:
                break

        return results

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        org_id = company.raw_data.get("org_id")
        if not org_id:
            return company, []
        matches = self.db.find_similar_companies_trgm(org_id, company.name, threshold=0.8)
        signals: list[BusinessSignal] = []
        if matches:
            top = matches[0]
            signals.append(
                BusinessSignal(
                    signal=f"Matched existing internal CRM record ({top['name']})",
                    signal_type="INTERNAL_CRM_MATCH",
                    source_url=f"internal://company/{top['id']}",
                    source_type=self.code,
                    source_layer=self.layer,
                    source_reliability=self.reliability,
                    raw_text=f"Similarity={top.get('sim')}",
                )
            )
        return company, signals
