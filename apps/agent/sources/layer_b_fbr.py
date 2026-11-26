from __future__ import annotations

from datetime import datetime, timezone
from io import BytesIO
from typing import Any

import httpx
import openpyxl

from models.company import EnrichedCompany, FBRBusinessData, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.identity_matcher import normalize_name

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

    def _find_col(candidates: list[str], default_idx: int) -> int:
        for idx, h in enumerate(headers):
            if any(c in h for c in candidates):
                return idx
        return default_idx if default_idx < len(headers) else 0

    ntn_idx = _find_col(["ntn", "cnic"], 0)
    name_idx = _find_col(["name", "business"], 1)
    status_idx = _find_col(["status", "atl"], 2)
    strn_idx = _find_col(["strn", "sales tax"], 3)

    parsed: list[FBRBusinessData] = []
    now = datetime.now(timezone.utc)
    for row in rows_iter:
        if len(parsed) >= max_rows:
            break
        if not row or all(cell is None for cell in row):
            continue
        bname = str(row[name_idx] or "").strip()
        if not bname:
            continue
        ntn_val = str(row[ntn_idx] or "").strip() or None
        strn_val = str(row[strn_idx] or "").strip() if strn_idx < len(row) else None
        status_val = str(row[status_idx] or "ACTIVE").strip().upper() if status_idx < len(row) else "ACTIVE"
        parsed.append(
            FBRBusinessData(
                ntn=ntn_val,
                strn=strn_val or None,
                business_name=bname,
                status=status_val or "ACTIVE",
                is_sales_tax_registered=bool(strn_val) or "ACTIVE" in status_val,
                source_url=FBR_ATL_PUBLIC_URL,
                checked_at=now,
            )
        )
    return parsed


def assess_fbr_invoicing_need(fbr_data: FBRBusinessData, company: EnrichedCompany) -> BusinessSignal | None:
    """Evaluate FBR Digital Invoicing need from FBR ATL / Sales Tax registration status."""
    if not (fbr_data.is_sales_tax_registered or fbr_data.status == "ACTIVE"):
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
    """Layer B (Layer 2): FBR ATL-ST / ATL-IT public registry lookup with 7-day cache."""

    code = "LAYER_B_REGISTRIES"
    name = "FBR ATL Public Registry"
    layer = 2
    reliability = 0.92

    async def lookup_company(self, name: str, ntn: str | None = None) -> FBRBusinessData | None:
        cache_key = (ntn or normalize_name(name)).strip().lower()
        if not cache_key:
            return None

        cached = self.cache.get("fbr_atl", cache_key)
        if cached is not None:
            return FBRBusinessData(**cached)

        await self.rate_limiter.acquire("fbr", 20)
        try:
            async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
                params = {"NTN": ntn} if ntn else {"Name": name}
                resp = await client.get(FBR_ATL_PUBLIC_URL, params=params)
                if resp.status_code == 200 and "active" in resp.text.lower():
                    data = FBRBusinessData(
                        ntn=ntn,
                        business_name=name,
                        status="ACTIVE",
                        is_sales_tax_registered=True,
                        source_url=str(resp.url),
                        checked_at=datetime.now(timezone.utc),
                    )
                    self.cache.set("fbr_atl", cache_key, data.model_dump(mode="json"))
                    return data
        except Exception as exc:
            self.logger.debug("fbr_public_lookup_unavailable", name=name, error=str(exc))

        return None

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        xlsx_bytes = query_params.get("fbr_xlsx_bytes")
        if not xlsx_bytes:
            return []
        entries = parse_fbr_atl_xlsx(xlsx_bytes, max_rows=int(query_params.get("limit") or 50))
        companies: list[RawCompany] = []
        for entry in entries:
            companies.append(
                RawCompany(
                    name=entry.business_name,
                    normalized_name=normalize_name(entry.business_name),
                    ntn=entry.ntn,
                    primary_source=self.code,
                    source_url=entry.source_url,
                    source_urls=[entry.source_url],
                    source_reliability=self.reliability,
                    raw_data={"fbr": entry.model_dump(mode="json")},
                )
            )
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
