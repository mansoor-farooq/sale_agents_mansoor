from __future__ import annotations

from typing import Any

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource, append_run_provenance, attach_provenance, build_provenance_record

SECP_SEARCH_URL = "https://eservices.secp.gov.pk/eServices/NameSearch"


class SECPRegistrySource(BaseSource):
    """Layer D (Layer 4): SECP public corporate registry validation."""

    code = "LAYER_D_SECP"
    name = "SECP Public Corporate Registry"
    layer = 4
    reliability = 0.90

    async def validate_company(self, name: str, secp_id: str | None = None) -> dict[str, Any] | None:
        """Live SECP lookup is off: we have no parser for a verifiable result row.

        A search page echoing the company name is not an incorporation record.
        Returning None means "not checked". Old cache entries are ignored.
        """
        self.logger.info("registry_lookup_not_verifiable", registry="SECP", company=name)
        return None

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        append_run_provenance(
            query_params,
            build_provenance_record(
                source=self.code,
                status="INDICATOR_ONLY",
                source_url=SECP_SEARCH_URL,
                source_record_date=None,
                license_note="No live SECP record lookup was performed; this source remains indicator-only.",
                parser_version="secp-indicator-only-v1",
            ),
        )
        return []

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        res = await self.validate_company(company.name, company.secp_id)
        if not res:
            attach_provenance(
                company.raw_data,
                build_provenance_record(
                    source=self.code,
                    status="INDICATOR_ONLY",
                    source_url=SECP_SEARCH_URL,
                    source_record_date=None,
                    license_note="No live SECP record lookup was performed; this source remains indicator-only.",
                    parser_version="secp-indicator-only-v1",
                ),
            )
            return company, []

        if res.get("secp_id") and not company.secp_id:
            company.secp_id = res["secp_id"]
        src_url = res["source_url"]
        if src_url not in company.source_urls:
            company.source_urls.append(src_url)

        return company, [
            BusinessSignal(
                signal=f"SECP incorporated company record validated for {company.name}",
                signal_type="CORPORATE_REGISTRY",
                source_url=src_url,
                source_type=self.code,
                source_layer=self.layer,
                source_reliability=self.reliability,
            )
        ]
