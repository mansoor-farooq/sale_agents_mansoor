"""Audit-only eligibility integration. This slice never enforces a decision."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import ValidationError

from tools.claims import ClaimRecord, SourceDocument
from tools.eligibility import IcpPolicy, evaluate_eligibility


def build_shadow_decision(company: dict[str, Any], *, org_id: str,
                          policy: IcpPolicy | None = None,
                          exclusion_entries: list[dict[str, Any]] | None = None,
                          now: datetime | None = None) -> dict[str, Any]:
    company_id = company.get("id") or company.get("_company_key") or (
        company.get("domain") or company.get("normalized_name") or company.get("name") or ""
    ).lower()
    raw = company.get("raw_data") or {}
    issues: list[str] = []
    if not isinstance(raw, dict):
        issues.append("Evidence bundle must be an object")
        raw = {}
    claims: list[ClaimRecord] = []
    def items(key: str) -> list:
        value = raw.get(key, [])
        if not isinstance(value, list):
            issues.append(key + " must be a list")
            return []
        return value

    sources = items("evidence_sources")
    issues.extend(item for item in items("evidence_issues") if isinstance(item, str))
    records = items("evidence_claims")
    for index, record in enumerate(records):
        try:
            claim = ClaimRecord.model_validate(record)
        except (ValidationError, TypeError, ValueError):
            issues.append(f"Claim {index}: invalid validated-claim record")
            continue
        if not org_id or not company_id or claim.org_id != org_id or claim.company_id != company_id:
            issues.append(f"Claim {index}: tenant or company does not match")
            continue
        if ((claim.subject_type == "COMPANY" and claim.subject_id != company_id)
                or (claim.subject_type == "COMPANY" and not claim.field.startswith(("company.", "signal.")))
                or (claim.subject_type == "PERSON" and not claim.field.startswith("person."))):
            issues.append(f"Claim {index}: subject does not match")
            continue
        claims.append(claim)
    entries = exclusion_entries or []
    valid_entries = [entry for entry in entries if isinstance(entry, dict)
                     and entry.get("entryType") in {"EMAIL", "DOMAIN", "PHONE", "COMPANY"}
                     and isinstance(entry.get("value"), str) and entry["value"].strip()]
    # Suppression entries can prove a match, but they are not a complete
    # customer/competitor exclusion list. A non-match therefore stays UNKNOWN.
    exclusion_checked = False
    company_domain = str(company.get("domain") or "").strip().lower().removeprefix("www.")
    company_name = str(company.get("name") or "").strip().lower()
    company_email = str(company.get("main_email") or company.get("mainEmail") or "").strip().lower()
    company_phone = str(company.get("main_phone") or company.get("mainPhone") or "").strip().lower()
    excluded = False
    for entry in valid_entries:
        value = entry["value"].strip().lower()
        if entry["entryType"] == "DOMAIN":
            excluded = excluded or company_domain == value.removeprefix("www.")
        elif entry["entryType"] == "EMAIL":
            excluded = excluded or bool(company_email and company_email == value)
        elif entry["entryType"] == "PHONE":
            excluded = excluded or bool(company_phone and company_phone == value)
        elif entry["entryType"] == "COMPANY":
            excluded = excluded or value in {company_name, company_id.lower()}
    decision = evaluate_eligibility(
        org_id=org_id, company_id=company_id, claims=claims,
        policy=policy if policy is not None else IcpPolicy(),
        exclusion_checked=exclusion_checked, excluded=excluded, now=now,
    )
    source_fields = set(SourceDocument.model_fields) - {"text"}
    scoped_sources = []
    for index, source in enumerate(sources):
        if (not isinstance(source, dict) or not org_id or not company_id
                or source.get("org_id") != org_id or source.get("company_id") != company_id):
            issues.append(f"Source {index}: invalid record or tenant/company mismatch")
            continue
        scoped_sources.append({key: value for key, value in source.items() if key in source_fields})
    return {"mode": "SHADOW", "decision": decision.model_dump(mode="json"),
            "claims": [claim.model_dump(mode="json") for claim in claims],
            "sources": scoped_sources, "issues": issues}


def attach_gemini_validation(shadow: dict[str, Any], result: dict[str, Any],
                             claims: list[Any] | None = None) -> dict[str, Any]:
    """Attach final validator evidence without replacing deterministic shadow fields."""
    decisions = result.get("decisions") if isinstance(result.get("decisions"), list) else []
    fields_by_id = {}
    for claim in claims or shadow.get("claims", []):
        if isinstance(claim, dict) and claim.get("id"):
            fields_by_id[str(claim["id"])] = claim.get("field")
        elif getattr(claim, "id", None):
            fields_by_id[str(claim.id)] = getattr(claim, "field", None)
    verdicts = {
        str(item["claim_id"]): {**dict(item), "field": fields_by_id.get(str(item["claim_id"]))}
        for item in decisions
        if isinstance(item, dict) and isinstance(item.get("claim_id"), str) and item.get("claim_id")
    }
    shadow["geminiValidation"] = {
        "status": str(result.get("status") or "ERROR"),
        "reason": result.get("reason"),
        "verdicts": verdicts,
        "decisions": [dict(item) for item in decisions if isinstance(item, dict)],
    }
    return shadow
