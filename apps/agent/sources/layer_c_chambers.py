from __future__ import annotations

import csv
from io import BytesIO, StringIO
from typing import Any

import openpyxl

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.identity_matcher import extract_domain, normalize_name, normalize_phone


def import_directory_rows(
    rows: list[dict[str, Any]],
    source_label: str = "chamber_import",
    default_source_url: str = "https://www.kcci.com.pk/members-directory",
) -> list[RawCompany]:
    """Convert parsed CSV/Excel directory rows into RawCompany records with source attribution."""
    companies: list[RawCompany] = []
    for row in rows:
        name = str(row.get("name") or row.get("company_name") or row.get("Company Name") or "").strip()
        if not name:
            continue
        website = str(row.get("website") or row.get("Website") or "").strip() or None
        source_url = str(row.get("source_url") or website or default_source_url).strip()
        phone = normalize_phone(str(row.get("phone") or row.get("main_phone") or row.get("Phone") or ""))
        email = str(row.get("email") or row.get("main_email") or row.get("Email") or "").strip() or None
        companies.append(
            RawCompany(
                name=name,
                normalized_name=normalize_name(name),
                domain=extract_domain(website or email),
                website=website,
                ntn=str(row.get("ntn") or row.get("NTN") or "").strip() or None,
                industry=str(row.get("industry") or row.get("Industry") or "").strip() or None,
                city=str(row.get("city") or row.get("City") or "Karachi").strip() or None,
                area=str(row.get("area") or row.get("Area") or "").strip() or None,
                main_phone=phone,
                main_email=email,
                primary_source="LAYER_C_CHAMBERS",
                source_url=source_url,
                source_urls=[source_url],
                source_reliability=0.88,
                raw_data={"import_source": source_label, **{k: v for k, v in row.items() if v is not None}},
            )
        )
    return companies


def parse_directory_csv(csv_text: str) -> list[RawCompany]:
    reader = csv.DictReader(StringIO(csv_text))
    return import_directory_rows(list(reader), source_label="csv_import")


def parse_directory_xlsx(content: bytes) -> list[RawCompany]:
    wb = openpyxl.load_workbook(BytesIO(content), read_only=True, data_only=True)
    sheet = wb.active
    rows_iter = sheet.iter_rows(values_only=True)
    headers_raw = next(rows_iter, None)
    if not headers_raw:
        return []
    headers = [str(h or "").strip() for h in headers_raw]
    dict_rows: list[dict[str, Any]] = []
    for row in rows_iter:
        if not row or all(v is None for v in row):
            continue
        dict_rows.append({headers[i]: row[i] for i in range(min(len(headers), len(row)))})
    return import_directory_rows(dict_rows, source_label="xlsx_import")


class ChambersDirectorySource(BaseSource):
    """Layer C (Layer 3): KCCI, FPCCI, SITE, KATI directory & CSV/Excel import source."""

    code = "LAYER_C_CHAMBERS"
    name = "Chambers & Industry Associations (KCCI, FPCCI, SITE, KATI)"
    layer = 3
    reliability = 0.88

    CHAMBER_URLS = {
        "KCCI": "https://www.kcci.com.pk",
        "FPCCI": "https://fpcci.org.pk",
        "SITE": "https://siteassociation.pk",
        "KATI": "https://kati.pk",
    }

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        if isinstance(query_params.get("import_rows"), list):
            return import_directory_rows(query_params["import_rows"])
        if isinstance(query_params.get("import_csv"), str):
            return parse_directory_csv(query_params["import_csv"])
        if isinstance(query_params.get("import_xlsx_bytes"), (bytes, bytearray)):
            return parse_directory_xlsx(bytes(query_params["import_xlsx_bytes"]))

        cache_key = f"{query_params.get('industry', '')}:{query_params.get('city', '')}".lower()
        cached = self.cache.get("chamber_directory", cache_key)
        if cached:
            return [RawCompany(**item) for item in cached]

        return []

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        rep = company.raw_data.get("chamber_representative")
        signals: list[BusinessSignal] = []
        if rep:
            signals.append(
                BusinessSignal(
                    signal=f"Chamber directory listing with representative {rep}",
                    signal_type="CHAMBER_DIRECTORY",
                    source_url=company.source_url or self.CHAMBER_URLS["KCCI"],
                    source_type=self.code,
                    source_layer=self.layer,
                    source_reliability=self.reliability,
                    raw_text=str(rep),
                )
            )
        return company, signals
