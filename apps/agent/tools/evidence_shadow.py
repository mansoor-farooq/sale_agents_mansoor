"""Audit-only eligibility integration. This slice never enforces a decision."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import ValidationError

from tools.claims import ClaimRecord, SourceDocument
from tools.eligibility import IcpPolicy, evaluate_eligibility


def build_shadow_decision(company: dict[str, Any], *, org_id: str,
                          policy: IcpPolicy | None = None,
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
    # SavedIcp and exclusion-list integration are pending. Search criteria and
    # campaign config cannot stand in for an owner-confirmed policy or list check.
    decision = evaluate_eligibility(
        org_id=org_id, company_id=company_id, claims=claims,
        policy=policy if policy is not None else IcpPolicy(),
        exclusion_checked=False, now=now,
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
