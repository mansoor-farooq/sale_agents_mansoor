from __future__ import annotations

from datetime import datetime, timezone
import hashlib
from io import BytesIO
from typing import Any

import openpyxl

from models.company import EnrichedCompany, FBRBusinessData, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource, append_run_provenance, attach_provenance, build_provenance_record
from tools.identity_matcher import normalize_name
from tools.run_context import current_org_id

FBR_ATL_PUBLIC_URL = "https://e.fbr.gov.pk/esbn/Service.aspx?PID=ATL"


def parse_fbr_atl_xlsx(content: bytes, max_rows: int = 500) -> list[FBRBusinessData]:
    """Parse FBR Active Taxpayer List (.xlsx) bytes into structured FBRBusinessData rows."""
    wb = openpyxl.load_workbook(BytesIO(content), read_only=True, data_only=True)
    sheet = wb.active
    rows_iter = sheet.iter_rows(values_only=True)
    headers_raw = next(rows_iter, None)
    if not headers_raw:
        return []
    headers = [str(h or "").strip().lower() for h in headers_raw]

    def _find_col(candidates: list[str]) -> int | None:
        for idx, h in enumerate(headers):
            if any(c in h for c in candidates):
                return idx
        return None

    def _cell(row: tuple[Any, ...], idx: int | None) -> str:
        if idx is None or idx >= len(row):
            return ""
        return str(row[idx] or "").strip()

    ntn_idx = _find_col(["ntn", "cnic"])
    name_idx = _find_col(["name", "business"])
    if ntn_idx is None:
        ntn_idx = 0
    if name_idx is None:
        name_idx = 1 if len(headers) > 1 else 0
    # Status and STRN are claims about the taxpayer: read them only from a column
    # that is labelled as such, never from a positional guess.
    status_idx = _find_col(["status", "atl"])
    strn_idx = _find_col(["strn", "sales tax reg", "sales tax number", "sales tax no"])

    parsed: list[FBRBusinessData] = []
    now = datetime.now(timezone.utc)
    for row in rows_iter:
        if len(parsed) >= max_rows:
            break
        if not row or all(cell is None for cell in row):
            continue
        bname = _cell(row, name_idx)
        if not bname:
            continue
        ntn_val = _cell(row, ntn_idx) or None
        strn_val = _cell(row, strn_idx)
        if not any(ch.isdigit() for ch in strn_val):
            strn_val = ""
        status_val = _cell(row, status_idx).upper() or "UNKNOWN"
        parsed.append(
            FBRBusinessData(
                ntn=ntn_val,
                strn=strn_val or None,
                business_name=bname,
                status=status_val,
                is_sales_tax_registered=bool(strn_val),
                source_url=FBR_ATL_PUBLIC_URL,
                checked_at=now,
            )
        )
    return parsed


def assess_fbr_invoicing_need(fbr_data: FBRBusinessData, company: EnrichedCompany) -> BusinessSignal | None:
    """Evaluate FBR Digital Invoicing need from FBR ATL / Sales Tax registration status."""
    if not (fbr_data.is_sales_tax_registered and fbr_data.status == "ACTIVE"):
        return None
    tier_note = f" ({fbr_data.tier})" if fbr_data.tier else ""
    erp_note = f" currently using {company.existing_erp}" if company.existing_erp else ""
    return BusinessSignal(
        signal=f"Active FBR ATL / Sales Tax registered business{tier_note}{erp_note}",
        signal_type="TAX_REGISTRY",
        service="FBR_INVOICING",
        source_url=fbr_data.source_url,
        source_type="LAYER_B_REGISTRIES",
        source_layer=2,
        source_reliability=0.92,
        raw_text=f"NTN={fbr_data.ntn or 'N/A'}, Status={fbr_data.status}, SalesTax={fbr_data.is_sales_tax_registered}",
        confidence=0.82,
    )


class FBRRegistrySource(BaseSource):
    """Layer B (Layer 2): FBR Active Taxpayer List, from imported official files only."""

    code = "LAYER_B_REGISTRIES"
    name = "FBR ATL Public Registry"
    layer = 2
    reliability = 0.92

    async def lookup_company(self, name: str, ntn: str | None = None) -> FBRBusinessData | None:
        """Live ATL lookup is off: we have no parser for a verifiable result row.

        A word such as "active" somewhere on a page is not proof of registration.
        Returning None means "not checked", never "not registered". Old cache
        entries are deliberately ignored because the previous check wrote them.
        """
        self.logger.info("registry_lookup_not_verifiable", registry="FBR_ATL", company=name)
        return None

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        xlsx_bytes = query_params.get("fbr_xlsx_bytes")
        if not xlsx_bytes:
            append_run_provenance(
                query_params,
                build_provenance_record(
                    source=self.code,
                    status="NOT_CONFIGURED",
                    source_url=FBR_ATL_PUBLIC_URL,
                    source_record_date=None,
                    license_note="Official FBR ATL import; file reuse terms were not supplied.",
                    parser_version="fbr-atl-xlsx-v2",
                ),
            )
            return []
        file_date = query_params.get("fbr_file_date") or query_params.get("file_date")
        file_date = file_date.isoformat() if hasattr(file_date, "isoformat") else str(file_date or "") or None
        limit = int(query_params.get("limit") or 50)
        cache_key = f"{current_org_id()}:{hashlib.sha256(bytes(xlsx_bytes)).hexdigest()}:{file_date or 'undated'}:{limit}"
        cached = self.cache.get("fbr_atl", cache_key)
        if cached is not None:
            return [RawCompany(**item) for item in cached]

        await self.rate_limiter.acquire("fbr", 20)
        try:
            entries = parse_fbr_atl_xlsx(bytes(xlsx_bytes), max_rows=limit)
        except Exception as exc:
            append_run_provenance(
                query_params,
                build_provenance_record(
                    source=self.code,
                    status="ERROR",
                    source_url=FBR_ATL_PUBLIC_URL,
                    source_record_date=file_date,
                    license_note="Official FBR ATL import; file reuse terms were not supplied.",
                    parser_version="fbr-atl-xlsx-v2",
                    error=f"{type(exc).__name__}: {exc}",
                ),
            )
            raise
        companies: list[RawCompany] = []
        for entry in entries:
            raw_data = {"fbr": entry.model_dump(mode="json"), "source_mode": "ATL_IMPORT"}
            attach_provenance(
                raw_data,
                build_provenance_record(
                    source=self.code,
                    status="ATL_IMPORT",
                    source_url=entry.source_url,
                    source_record_date=file_date,
                    license_note="Official FBR ATL import; file reuse terms were not supplied.",
                    parser_version="fbr-atl-xlsx-v2",
                ),
            )
            companies.append(
                RawCompany(
                    name=entry.business_name,
                    normalized_name=normalize_name(entry.business_name),
                    ntn=entry.ntn,
                    primary_source=self.code,
                    source_url=entry.source_url,
                    source_urls=[entry.source_url],
                    source_reliability=self.reliability,
                    raw_data=raw_data,
                )
            )
        if not companies:
            append_run_provenance(
                query_params,
                build_provenance_record(
                    source=self.code,
                    status="EMPTY",
                    source_url=FBR_ATL_PUBLIC_URL,
                    source_record_date=file_date,
                    license_note="Official FBR ATL import; file reuse terms were not supplied.",
                    parser_version="fbr-atl-xlsx-v2",
                ),
            )
        self.cache.set("fbr_atl", cache_key, [item.model_dump(mode="json") for item in companies], ttl_seconds=7 * 86400)
        return companies

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        fbr_data = company.fbr_data or await self.lookup_company(company.name, company.ntn)
        if fbr_data is None:
            return company, []

        company.fbr_data = fbr_data
        company.fbr_status = fbr_data.status
        company.is_sales_tax_registered = fbr_data.is_sales_tax_registered
        if fbr_data.ntn and not company.ntn:
            company.ntn = fbr_data.ntn
        if fbr_data.source_url not in company.source_urls:
            company.source_urls.append(fbr_data.source_url)

        signals: list[BusinessSignal] = []
        sig = assess_fbr_invoicing_need(fbr_data, company)
        if sig is not None:
            signals.append(sig)
        return company, signals
