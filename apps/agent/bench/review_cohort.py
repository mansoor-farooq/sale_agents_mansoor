"""Export source-backed discovery candidates for human benchmark review.

This module never decides whether a domain is official.  It only preserves
facts already supplied by an approved free source and marks every output row as
pending human review.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit


APPROVED_SOURCES = frozenset({
    "LAYER_J_OSM",
    "LAYER_L_WIKIDATA",
    "LAYER_C_CHAMBERS",
    "LAYER_B_REGISTRIES",
    "LAYER_D_SECP",
})
OUTPUT_FIELDS = (
    "company_name",
    "source",
    "source_url",
    "official_website_candidate",
    "domain",
    "city",
    "industry",
    "business_type",
    "retrieved_at",
    "source_record_date",
    "license_note",
    "parser_version",
    "review_status",
    "official_domain_confirmed",
    "label_source",
    "labeler",
    "review_reason",
)
LABEL_FIELDS = (
    "official_domain_confirmed",
    "label_source",
    "labeler",
    "review_reason",
)


def _http_url(value: Any, *, field: str) -> str:
    cleaned = str(value or "").strip()
    parsed = urlsplit(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError(f"invalid {field}: explicit http(s) URL required")
    if parsed.username or parsed.password:
        raise ValueError(f"invalid {field}: credentials are not allowed")
    return cleaned


def _host(value: str) -> str:
    parsed = urlsplit(value)
    return (parsed.hostname or "").casefold().rstrip(".").removeprefix("www.")


def _provenance(row: dict[str, Any], source: str, source_url: str) -> dict[str, Any]:
    raw_data = row.get("raw_data")
    records = raw_data.get("provenance") if isinstance(raw_data, dict) else None
    if not isinstance(records, list) or not records:
        raise ValueError("missing provenance record")
    record = records[0]
    if not isinstance(record, dict):
        raise ValueError("malformed provenance record")
    required = ("source", "status", "retrieved_at", "parser_version")
    if any(not str(record.get(field) or "").strip() for field in required):
        raise ValueError("malformed provenance record: required field missing")
    if str(record["source"]).strip().upper() != source:
        raise ValueError("provenance source does not match candidate source")
    if str(record["status"]).strip().upper() not in {"OK", "ATL_IMPORT", "INDICATOR_ONLY"}:
        raise ValueError("provenance status is not candidate-ready")
    if record.get("source_url") and _http_url(record["source_url"], field="provenance source_url") != source_url:
        raise ValueError("provenance source_url does not match candidate source_url")
    if "source_record_date" not in record:
        raise ValueError("malformed provenance record: source_record_date missing")
    return record


def _review_row(row: dict[str, Any]) -> dict[str, str]:
    if not isinstance(row, dict):
        raise ValueError("candidate row must be an object")
    source = str(row.get("primary_source") or row.get("source") or "").strip().upper()
    if source not in APPROVED_SOURCES:
        raise ValueError(f"unsupported source: {source or '<empty>'}")
    source_url = _http_url(row.get("source_url"), field="source_url")
    provenance = _provenance(row, source, source_url)

    website_value = str(row.get("website") or "").strip()
    website = _http_url(website_value, field="website") if website_value else ""
    supplied_domain = str(row.get("domain") or "").strip().casefold().removeprefix("www.")
    domain = _host(website) if website else ""
    if supplied_domain and not website:
        raise ValueError("domain without an explicit website is not accepted")
    if supplied_domain and supplied_domain != domain:
        raise ValueError("domain does not match the explicit website host")

    def text(field: str) -> str:
        value = row.get(field)
        return str(value).strip() if value is not None else ""

    company_name = text("name") or text("company_name")
    if not company_name:
        raise ValueError("company name is required; no name may be invented")

    return {
        "company_name": company_name,
        "source": source,
        "source_url": source_url,
        "official_website_candidate": website,
        "domain": domain,
        "city": text("city"),
        "industry": text("industry"),
        "business_type": text("business_type"),
        "retrieved_at": str(provenance["retrieved_at"]).strip(),
        "source_record_date": str(provenance.get("source_record_date") or "").strip(),
        "license_note": str(provenance.get("license_note") or "").strip(),
        "parser_version": str(provenance["parser_version"]).strip(),
        "review_status": "PENDING_HUMAN_REVIEW",
        "official_domain_confirmed": "",
        "label_source": "",
        "labeler": "",
        "review_reason": "",
    }


def _dedupe_rows(rows: list[dict[str, str]], limit: int) -> list[dict[str, str]]:
    bounded_limit = max(0, min(int(limit), 150))
    result_rows: list[dict[str, str]] = []
    seen_names: set[str] = set()
    seen_domains: set[str] = set()
    for item in rows:
        name_key = re.sub(r"\s+", " ", item["company_name"].strip().casefold())
        domain_key = item["domain"].strip().casefold()
        if name_key in seen_names or (domain_key and domain_key in seen_domains):
            continue
        seen_names.add(name_key)
        if domain_key:
            seen_domains.add(domain_key)
        result_rows.append(item)
        if len(result_rows) >= bounded_limit:
            break
    return result_rows


def build_review_rows(candidates: list[dict[str, Any]], *, limit: int = 150) -> list[dict[str, str]]:
    """Validate, identity-deduplicate, and mark candidates without labels.

    A company can arrive from more than one approved source URL. Keeping both
    rows would consume the finite human-review cohort with duplicate companies
    and later fail the unique-company gold-input contract. The first explicit
    source row wins; no facts are merged or inferred across sources.
    """
    if not isinstance(candidates, list):
        raise ValueError("candidates must be a list")
    bounded_limit = max(0, min(int(limit), 150))
    validated: list[dict[str, str]] = []
    for candidate in candidates:
        validated.append(_review_row(candidate))
        if len(_dedupe_rows(validated, bounded_limit)) >= bounded_limit:
            break
    return _dedupe_rows(validated, limit)


def _validate_review_row(row: dict[str, Any]) -> dict[str, str]:
    """Validate an already-exported row without assigning any review label."""
    if not isinstance(row, dict):
        raise ValueError("review row must be an object")
    missing = [field for field in OUTPUT_FIELDS if field not in row]
    if missing:
        raise ValueError(f"review row missing field: {missing[0]}")
    normalized = {field: str(row.get(field) or "").strip() for field in OUTPUT_FIELDS}
    if normalized["source"] not in APPROVED_SOURCES:
        raise ValueError("review row has unsupported source")
    _http_url(normalized["source_url"], field="source_url")
    if not normalized["company_name"]:
        raise ValueError("review row company name is required")
    if normalized["review_status"] != "PENDING_HUMAN_REVIEW":
        raise ValueError("review row status must remain PENDING_HUMAN_REVIEW")
    if any(normalized[field] for field in LABEL_FIELDS):
        raise ValueError("review row labels must remain blank")
    website = normalized["official_website_candidate"]
    domain = normalized["domain"]
    if website:
        expected_domain = _host(_http_url(website, field="official_website_candidate"))
        if domain != expected_domain:
            raise ValueError("review row domain does not match official website candidate")
    elif domain:
        raise ValueError("review row domain requires an explicit website candidate")
    if not normalized["retrieved_at"] or not normalized["parser_version"]:
        raise ValueError("review row provenance metadata is incomplete")
    return normalized


def load_candidates(path: Path) -> list[dict[str, Any]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(payload, list):
        candidates = payload
    elif isinstance(payload, dict):
        candidates = payload.get("companies")
    else:
        candidates = None
    if not isinstance(candidates, list) or not all(isinstance(item, dict) for item in candidates):
        raise ValueError("input JSON must be a list or an object with a companies list")
    return candidates


def load_review_packet(path: Path) -> list[dict[str, str]]:
    """Load only this exporter's pending-review JSON envelope."""
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict) or payload.get("review_status") != "PENDING_HUMAN_REVIEW":
        raise ValueError("review packet must have PENDING_HUMAN_REVIEW status")
    rows = payload.get("rows")
    if not isinstance(rows, list):
        raise ValueError("review packet rows must be a list")
    return _dedupe_rows([_validate_review_row(row) for row in rows], 150)


def write_review_rows(rows: list[dict[str, str]], output: Path) -> None:
    """Write only an explicitly requested review path, never benchmark labels."""
    if output.name.casefold() in {"seeds.csv", "gold.csv"}:
        raise ValueError("review output cannot overwrite benchmark seed/gold files")
    normalized_rows = [_validate_review_row(row) for row in rows]
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.suffix.casefold() == ".json":
        output.write_text(json.dumps({"review_status": "PENDING_HUMAN_REVIEW", "rows": normalized_rows}, indent=2) + "\n",
                          encoding="utf-8")
        return
    if output.suffix.casefold() != ".csv":
        raise ValueError("output must use .csv or .json")
    with output.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=OUTPUT_FIELDS)
        writer.writeheader()
        writer.writerows(normalized_rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="Export free-source candidates for human review.")
    parser.add_argument("--input", type=Path, required=True, help="JSON candidate list from a free source run")
    parser.add_argument("--output", type=Path, required=True, help="Explicit .csv or .json review output path")
    parser.add_argument("--limit", type=int, default=150)
    args = parser.parse_args()
    input_payload = json.loads(args.input.read_text(encoding="utf-8"))
    if isinstance(input_payload, dict) and "rows" in input_payload:
        rows = load_review_packet(args.input)[:max(0, min(int(args.limit), 150))]
    else:
        rows = build_review_rows(load_candidates(args.input), limit=args.limit)
    write_review_rows(rows, args.output)
    print(f"Review rows: {len(rows)}")
    print("Review status: PENDING_HUMAN_REVIEW")


if __name__ == "__main__":
    main()
