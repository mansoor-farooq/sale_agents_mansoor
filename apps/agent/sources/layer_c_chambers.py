from __future__ import annotations

import csv
import json
from io import BytesIO, StringIO
from typing import Any

import openpyxl

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource, append_run_provenance, build_provenance_record
from tools.identity_matcher import extract_domain, normalize_name, normalize_phone
from tools.run_context import current_org_id
from tools.scraper import OK, scrape_url


def import_directory_rows(
    rows: list[dict[str, Any]],
    source_label: str = "chamber_import",
    default_source_url: str = "https://www.kcci.com.pk/members-directory",
    target_criteria: dict[str, Any] | None = None,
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
        raw_data = {
            "import_source": source_label,
            **{k: v for k, v in row.items() if v is not None},
            "target_criteria": dict(target_criteria or row.get("target_criteria") or {}),
        }
        raw_data.pop("provenance", None)
        raw_data["provenance"] = [
            build_provenance_record(
                source="LAYER_C_CHAMBERS",
                status="OK" if source_label == "chamber_live_directory" else "IMPORTED",
                source_url=source_url,
                source_record_date=row.get("source_record_date"),
                license_note="Chamber listing license/terms were not included with this row.",
                parser_version="chamber-directory-v1",
            )
        ]
        companies.append(
            RawCompany(
                name=name,
                normalized_name=normalize_name(name),
                domain=extract_domain(website or email),
                website=website,
                ntn=str(row.get("ntn") or row.get("NTN") or "").strip() or None,
                industry=str(row.get("industry") or row.get("Industry") or "").strip() or None,
                city=str(row.get("city") or row.get("City") or "").strip() or None,
                area=str(row.get("area") or row.get("Area") or "").strip() or None,
                main_phone=phone,
                main_email=email,
                primary_source="LAYER_C_CHAMBERS",
                source_url=source_url,
                source_urls=[source_url],
                source_reliability=0.88,
                raw_data=raw_data,
            )
        )
    return companies


def parse_directory_csv(csv_text: str, target_criteria: dict[str, Any] | None = None) -> list[RawCompany]:
    reader = csv.DictReader(StringIO(csv_text))
    return import_directory_rows(list(reader), source_label="csv_import", target_criteria=target_criteria)


def parse_directory_xlsx(content: bytes, target_criteria: dict[str, Any] | None = None) -> list[RawCompany]:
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
    return import_directory_rows(dict_rows, source_label="xlsx_import", target_criteria=target_criteria)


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
            return import_directory_rows(
                query_params["import_rows"],
                target_criteria={key: query_params[key] for key in ("city", "industry") if query_params.get(key)},
            )
        if isinstance(query_params.get("import_csv"), str):
            return parse_directory_csv(
                query_params["import_csv"],
                target_criteria={key: query_params[key] for key in ("city", "industry") if query_params.get(key)},
            )
        if isinstance(query_params.get("import_xlsx_bytes"), (bytes, bytearray)):
            return parse_directory_xlsx(
                bytes(query_params["import_xlsx_bytes"]),
                target_criteria={key: query_params[key] for key in ("city", "industry") if query_params.get(key)},
            )

        chamber_urls = list(query_params.get("chamber_urls") or [])
        if not chamber_urls and (query_params.get("enable_chamber_scrape") or query_params.get("enableChamberScrape")):
            chamber_urls = [
                f"{self.CHAMBER_URLS['KCCI']}/members-directory",
                f"{self.CHAMBER_URLS['SITE']}/members",
                f"{self.CHAMBER_URLS['KATI']}/members",
            ]
        if not chamber_urls:
            append_run_provenance(
                query_params,
                build_provenance_record(
                    source=self.code,
                    status="NOT_CONFIGURED",
                    source_url=None,
                    source_record_date=None,
                    license_note="Chamber listing license/terms were not supplied.",
                    parser_version="chamber-directory-v1",
                ),
            )
            return []

        limit = int(query_params.get("limit") or 20)
        city = str(query_params.get("city") or "Karachi").strip()
        industry = str(query_params.get("industry") or "").strip() or None
        cache_key = json.dumps(
            {
                "org_id": current_org_id(),
                "chamber_urls": chamber_urls,
                "limit": limit,
                "city": city,
                "industry": industry,
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        cached = self.cache.get("chamber_directory", cache_key)
        if cached is not None:
            return [RawCompany(**item) for item in cached]

        rows: list[dict[str, Any]] = []
        for url in chamber_urls:
            page = await scrape_url(url)
            if page.outcome != OK:
                append_run_provenance(
                    query_params,
                    build_provenance_record(
                        source=self.code,
                        status=str(page.outcome),
                        source_url=page.final_url or url,
                        source_record_date=None,
                        license_note="Chamber listing license/terms were not supplied by the page parser.",
                        parser_version="chamber-directory-v1",
                        error=page.error,
                    ),
                )
                continue
            for cand in page.list_candidates[:limit]:
                name = str(cand.get("name") or "").strip()
                if not name:
                    continue
                rows.append(
                    {
                        "name": name,
                        "website": cand.get("website"),
                        "phone": cand.get("phone"),
                        "email": cand.get("email"),
                        "city": cand.get("city") or cand.get("City"),
                        "industry": cand.get("industry") or cand.get("Industry"),
                        "source_url": cand.get("source_url") or page.final_url or url,
                    }
                )
        companies = import_directory_rows(
            rows,
            source_label="chamber_live_directory",
            target_criteria={"city": city, "industry": industry},
        )[:limit]
        if companies:
            self.cache.set("chamber_directory", cache_key, [c.model_dump(mode="json") for c in companies])
        return companies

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
