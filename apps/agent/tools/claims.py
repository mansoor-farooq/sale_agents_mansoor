"""Field-level source support for the Phase 2 shadow gate.

VERIFIED means the stated value occurs in its attributed source, not that a
website is infallible. This module does no fetching and grants no contact consent.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlsplit

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

FIELD_WINDOWS = {
    "company.name": 90, "company.entity_type": 90,
    "company.city": 180, "company.address": 180, "company.industry": 180,
    "company.business_type": 180, "company.employees": 90, "company.operation": 90,
    "company.email": 90, "company.phone": 90,
    "person.role": 90, "person.email": 90, "person.phone": 90,
    "signal.expansion": 90,
}
DATED_FIELDS = {"person.role", "signal.expansion"}


def stable_id(*values: object) -> str:
    return hashlib.sha256(json.dumps(values, ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()


def normalized(value: str) -> str:
    return " ".join(unicodedata.normalize("NFC", value).split()).casefold()


def _contains(text: str, value: str) -> bool:
    return bool(re.search(r"(?<!\w)" + re.escape(normalized(value)) + r"(?!\w)", normalized(text)))


def _host(url: str) -> str:
    parsed = urlsplit(url)
    if parsed.scheme not in {"http", "https"} or parsed.username or parsed.password:
        return ""
    return (parsed.hostname or "").lower().rstrip(".").removeprefix("www.")


class EvidenceModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=True)


class SourceDocument(EvidenceModel):
    id: str
    org_id: str
    company_id: str
    url: str
    text: str = Field(repr=False, exclude=True)
    content_hash: str
    retrieved_at: AwareDatetime
    observed_at: AwareDatetime | None = None

    @classmethod
    def from_text(cls, *, org_id: str, company_id: str, url: str, text: str,
                  retrieved_at: datetime, observed_at: datetime | None = None) -> SourceDocument:
        content_hash = hashlib.sha256(text.encode()).hexdigest()
        return cls(id=stable_id(org_id, company_id, url, content_hash, retrieved_at),
                   org_id=org_id, company_id=company_id, url=url, text=text,
                   content_hash=content_hash, retrieved_at=retrieved_at, observed_at=observed_at)


class ClaimProposal(EvidenceModel):
    org_id: str
    company_id: str
    subject_id: str
    subject_type: Literal["COMPANY", "PERSON"]
    field: str
    value: str = Field(min_length=1)
    source_document_id: str
    excerpt: str = Field(max_length=2000)
    basis: Literal["OBSERVED", "PROVIDER_REPORTED", "PREDICTED", "MODEL_INFERENCE", "USER_ENTERED"] = "OBSERVED"


class ClaimRecord(ClaimProposal):
    id: str
    source_url: str
    source_content_hash: str
    retrieved_at: AwareDatetime
    observed_at: AwareDatetime | None
    valid_until: AwareDatetime | None
    status: Literal["VERIFIED", "UNVERIFIED", "STALE"]
    verification_method: Literal["EXCERPT_MATCH"] = "EXCERPT_MATCH"
    reason: str


def validate_claim(proposal: ClaimProposal, source: SourceDocument, *, company_domain: str,
                   now: datetime | None = None) -> ClaimRecord:
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        raise ValueError("now must have a timezone")
    status = "UNVERIFIED"
    reason = "No supported field-level evidence"
    valid_until = None
    host = _host(source.url)
    expected = _host(company_domain if "://" in company_domain else "https://" + company_domain)
    same_entity = (proposal.org_id == source.org_id and proposal.company_id == source.company_id
                   and proposal.source_document_id == source.id)
    subject_matches = ((proposal.subject_type == "COMPANY" and proposal.subject_id == proposal.company_id
                        and proposal.field.startswith(("company.", "signal.")))
                       or (proposal.subject_type == "PERSON" and proposal.field.startswith("person.")))
    if not same_entity or not subject_matches:
        reason = "Source tenant, company or subject does not match"
    elif not host or not expected or not (host == expected or host.endswith("." + expected)):
        reason = "Source is not on the attributed company host"
    elif source.content_hash != hashlib.sha256(source.text.encode()).hexdigest():
        reason = "Source content hash does not match"
    elif proposal.field not in FIELD_WINDOWS:
        reason = "No validation policy for this field"
    elif proposal.basis != "OBSERVED":
        reason = "A web quote cannot verify inferred, predicted, entered or provider-reported data"
    elif source.retrieved_at > now or (source.observed_at and source.observed_at > now):
        reason = "Source timestamps are in the future"
    elif proposal.field in DATED_FIELDS and source.observed_at is None:
        reason = "This field requires the source's own date"
    elif not proposal.excerpt or not _contains(source.text, proposal.excerpt) or not _contains(proposal.excerpt, proposal.value):
        reason = "Quoted passage or value is absent from the source"
    elif re.search(r"\b(?:not|no|never|without)\s+" + re.escape(normalized(proposal.value)) + r"(?!\w)", normalized(proposal.excerpt)):
        reason = "Quoted passage negates this value"
    else:
        # Undated company listings mean seen on retrieved_at; never invent observed_at.
        anchor = source.observed_at or source.retrieved_at
        valid_until = min(anchor, source.retrieved_at) + timedelta(days=FIELD_WINDOWS[proposal.field])
        status = "VERIFIED" if valid_until > now else "STALE"
        reason = "Value supported by attributed source passage" if status == "VERIFIED" else "Source evidence expired"
    return ClaimRecord(**proposal.model_dump(),
        id=stable_id(proposal.model_dump(), source.content_hash, source.retrieved_at),
        source_url=source.url, source_content_hash=source.content_hash,
        retrieved_at=source.retrieved_at, observed_at=source.observed_at,
        valid_until=valid_until, status=status, reason=reason)



def build_page_evidence(pages, *, org_id: str, company_id: str, company_domain: str,
                        now: datetime | None = None) -> dict:
    """Validate crawler proposals against fetched visible text; retain no raw page.

    Crawl timestamps are required, never replaced by the decision time. Unsupported
    metadata/link proposals stay unverified; page filters supply no facts here.
    """
    from pydantic import ValidationError

    sources: dict[str, dict] = {}
    claims: list[dict] = []
    issues: list[str] = []
    if not org_id or not company_id:
        return {"sources": [], "claims": [], "issues": ["Missing tenant or company identity"]}
    fields = {"organization_name": "company.name", "email": "company.email",
              "phone": "company.phone", "address": "company.address"}
    for page_index, page in enumerate(pages):
        url = page.final_url or page.url
        for proposal_index, item in enumerate(page.claims):
            label = f"Page {page_index}, proposal {proposal_index}"
            if not isinstance(item, dict) or item.get("field") not in fields:
                issues.append(label + ": unsupported proposal")
                continue
            if item.get("source_url") != url:
                issues.append(label + ": proposal URL does not match fetched page")
                continue
            try:
                source = SourceDocument.from_text(
                    org_id=org_id, company_id=company_id, url=url, text=page.text,
                    retrieved_at=item.get("fetched_at"),
                )
                proposal = ClaimProposal(
                    org_id=org_id, company_id=company_id, subject_id=company_id,
                    subject_type="COMPANY", field=fields[item["field"]], value=item.get("value"),
                    source_document_id=source.id, excerpt=item.get("passage"),
                )
                claim = validate_claim(proposal, source, company_domain=company_domain, now=now)
            except (ValidationError, ValueError, TypeError):
                # Do not expose rejected input (which can contain arbitrary page content).
                issues.append(label + ": invalid evidence value or timestamp")
                continue
            sources[source.id] = source.model_dump(mode="json")
            claims.append(claim.model_dump(mode="json"))
    return {"sources": list(sources.values()), "claims": claims, "issues": issues}
