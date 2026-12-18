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
    "company.city": 180, "company.operating_city": 180, "company.address": 180, "company.industry": 180,
    "company.business_type": 180, "company.employees": 90, "company.operation": 90,
    "company.email": 90, "company.phone": 90,
    "person.name": 90, "person.role": 90, "person.email": 90, "person.phone": 90,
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
    source_type: str | None = None
    ttl_days: int | None = Field(default=None, ge=1)

    @classmethod
    def from_text(cls, *, org_id: str, company_id: str, url: str, text: str,
                  retrieved_at: datetime, observed_at: datetime | None = None,
                  source_type: str | None = None, ttl_days: int | None = None) -> SourceDocument:
        content_hash = hashlib.sha256(text.encode()).hexdigest()
        return cls(id=stable_id(org_id, company_id, url, content_hash, retrieved_at),
                   org_id=org_id, company_id=company_id, url=url, text=text,
                   content_hash=content_hash, retrieved_at=retrieved_at, observed_at=observed_at,
                   source_type=source_type, ttl_days=ttl_days)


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
    ttl_days: int | None = Field(default=None, ge=1)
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
    ttl_days = None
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
        ttl_days = FIELD_WINDOWS[proposal.field]
        if source.ttl_days is not None:
            ttl_days = min(ttl_days, source.ttl_days)
        valid_until = min(anchor, source.retrieved_at) + timedelta(days=ttl_days)
        status = "VERIFIED" if valid_until > now else "STALE"
        reason = "Value supported by attributed source passage" if status == "VERIFIED" else "Source evidence expired"
    return ClaimRecord(**proposal.model_dump(),
        id=stable_id(proposal.model_dump(), source.content_hash, source.retrieved_at),
        source_url=source.url, source_content_hash=source.content_hash,
        retrieved_at=source.retrieved_at, observed_at=source.observed_at,
        valid_until=valid_until, ttl_days=(ttl_days if valid_until else None), status=status, reason=reason)



def build_page_evidence(pages, *, org_id: str, company_id: str, company_domain: str,
                        now: datetime | None = None,
                        excluded_fields: set[str] | None = None) -> dict:
    """Validate crawler proposals against fetched visible text; retain no raw page.

    Crawl timestamps are required, never replaced by the decision time. Unsupported
    metadata/link proposals stay unverified; page filters supply no facts here.
    """
    from pydantic import ValidationError

    sources: dict[str, dict] = {}
    transient_sources: dict[str, SourceDocument] = {}
    claims: list[dict] = []
    issues: list[str] = []
    if not org_id or not company_id:
        return {"sources": [], "claims": [], "issues": ["Missing tenant or company identity"],
                "transient_sources": []}
    fields = {"organization_name": "company.name", "email": "company.email",
              "phone": "company.phone", "address": "company.address",
              "city": "company.city", "operating_city": "company.operating_city", "industry": "company.industry",
              "business_type": "company.business_type", "employees": "company.employees",
              "entity_type": "company.entity_type", "operation": "company.operation"}
    for page_index, page in enumerate(pages):
        url = page.final_url or page.url
        for proposal_index, item in enumerate(page.claims):
            label = f"Page {page_index}, proposal {proposal_index}"
            if not isinstance(item, dict) or item.get("field") not in fields:
                issues.append(label + ": unsupported proposal")
                continue
            if item.get("field") in (excluded_fields or set()):
                continue
            if item.get("source_url") != url:
                issues.append(label + ": proposal URL does not match fetched page")
                continue
            try:
                passage = item.get("passage")
                raw_html = getattr(page, "raw_html", "")
                if item.get("method") == "meta_tag" and raw_html:
                    from bs4 import BeautifulSoup
                    for tag in re.finditer(r"<meta\b[^>]*>", raw_html, re.I):
                        parsed = BeautifulSoup(tag.group(), "html.parser").find("meta")
                        if parsed and parsed.get("content") == item.get("value"):
                            expected_key = "og:site_name" if item.get("field") == "organization_name" else "industry"
                            if str(parsed.get("property") or parsed.get("name") or "").casefold() == expected_key:
                                passage = tag.group()
                                break
                source_text = raw_html if item.get("method") in {"json_ld", "meta_tag"} and passage and passage in raw_html else page.text
                if item.get("method") == "json_ld" and (not raw_html or passage not in raw_html):
                    # Preserve the audit record as UNVERIFIED when a caller has no original HTML.
                    source_text = page.text
                source = SourceDocument.from_text(
                    org_id=org_id, company_id=company_id, url=url, text=source_text,
                    retrieved_at=item.get("fetched_at"),
                    source_type="official_website",
                    ttl_days=21,
                )
                proposal = ClaimProposal(
                    org_id=org_id, company_id=company_id, subject_id=company_id,
                    subject_type="COMPANY", field=fields[item["field"]], value=item.get("value"),
                    source_document_id=source.id, excerpt=passage,
                )
                claim = validate_claim(proposal, source, company_domain=company_domain, now=now)
            except (ValidationError, ValueError, TypeError):
                # Do not expose rejected input (which can contain arbitrary page content).
                issues.append(label + ": invalid evidence value or timestamp")
                continue
            sources[source.id] = source.model_dump(mode="json")
            transient_sources[source.id] = source
            claims.append(claim.model_dump(mode="json"))
    return {"sources": list(sources.values()), "claims": claims, "issues": issues,
            "transient_sources": list(transient_sources.values())}


def build_person_evidence(*, org_id: str, company_id: str, person_id: str,
                          company_domain: str, field_evidence: dict,
                          now: datetime | None = None) -> dict:
    """Validate person field excerpts supplied by the first-party website extractor."""
    sources: dict[str, dict] = {}
    claims: list[dict] = []
    for field, item in (field_evidence or {}).items():
        if field not in {"person.name", "person.role", "person.email", "person.phone"} or not isinstance(item, dict):
            continue
        observed_at = item.get("observed_at")
        if isinstance(observed_at, str):
            try:
                observed_at = datetime.fromisoformat(observed_at.replace("Z", "+00:00"))
            except ValueError:
                continue
        if not isinstance(observed_at, datetime) or observed_at.tzinfo is None:
            continue
        excerpt = str(item.get("excerpt") or "")
        value = str(item.get("value") or "")
        if len(excerpt) > 2000:
            position = excerpt.find(value)
            if position < 0:
                continue
            start = max(0, position - 900)
            excerpt = excerpt[start:start + 2000]
        try:
            source = SourceDocument.from_text(
                org_id=org_id, company_id=company_id, url=str(item.get("source_url") or ""),
                text=excerpt, retrieved_at=observed_at,
                observed_at=observed_at, source_type="official_website", ttl_days=FIELD_WINDOWS[field],
            )
            proposal = ClaimProposal(
                org_id=org_id, company_id=company_id, subject_id=person_id,
                subject_type="PERSON", field=field, value=value,
                source_document_id=source.id, excerpt=excerpt,
            )
            claim = validate_claim(proposal, source, company_domain=company_domain, now=now)
        except (ValueError, TypeError):
            continue
        sources[source.id] = source.model_dump(mode="json")
        claims.append(claim.model_dump(mode="json"))
    return {"sources": list(sources.values()), "claims": claims}


async def validate_evidence(claims, sources, *, org_id: str, company_id: str,
                            company_domain: str, llm, now: datetime | None = None,
                            context_chars: int = 800) -> dict:
    """Gemini may review only deterministically valid, source-bounded claim proposals.

    The function returns a validation recommendation; it never mutates claim or
    lead status. Missing, stale, mismatched or ungrounded evidence stays pending.
    """
    from pydantic import ValidationError

    now = now or datetime.now(timezone.utc)
    source_map = sources if isinstance(sources, dict) else {source.id: source for source in sources}
    max_context = min(2000, max(0, context_chars))
    pending: dict[str, dict] = {}
    payload: list[dict[str, str]] = []
    deterministic: dict[str, bool] = {}
    claim_records: dict[str, ClaimRecord] = {}

    for raw in claims:
        raw_id = raw.id if isinstance(raw, ClaimRecord) else raw.get("id", "") if isinstance(raw, dict) else ""
        try:
            claim = raw if isinstance(raw, ClaimRecord) else ClaimRecord.model_validate(raw)
        except (ValidationError, TypeError, ValueError):
            pending[str(raw_id or "UNKNOWN")] = {
                "claim_id": str(raw_id or "UNKNOWN"), "verdict": "PENDING_VALIDATION",
                "validation_status": "PENDING_VALIDATION",
                "accepted": False, "reason": "invalid_claim_record",
            }
            continue

        source = source_map.get(claim.source_document_id)
        if source is None:
            source = next((item for item in source_map.values()
                           if isinstance(item, SourceDocument) and item.id == claim.source_document_id), None)
        valid = isinstance(source, SourceDocument)
        checked = None
        if valid:
            proposal = ClaimProposal(
                org_id=claim.org_id, company_id=claim.company_id, subject_id=claim.subject_id,
                subject_type=claim.subject_type, field=claim.field, value=claim.value,
                source_document_id=claim.source_document_id, excerpt=claim.excerpt, basis=claim.basis,
            )
            checked = validate_claim(proposal, source, company_domain=company_domain, now=now)
            valid = (
                org_id == claim.org_id == source.org_id
                and company_id == claim.company_id == source.company_id
                and claim.source_url == source.url
                and claim.source_content_hash == source.content_hash
                and claim.retrieved_at == source.retrieved_at
                and claim.observed_at == source.observed_at
                and source.content_hash == hashlib.sha256(source.text.encode()).hexdigest()
                and claim.excerpt in source.text
                and claim.status == "VERIFIED"
                and claim.valid_until is not None and claim.valid_until > now
                and checked.status == "VERIFIED"
                and checked.id == claim.id
                and checked.valid_until == claim.valid_until
            )
        deterministic[claim.id] = valid
        claim_records[claim.id] = claim
        if not valid:
            pending[claim.id] = {
                "claim_id": claim.id, "verdict": "PENDING_VALIDATION",
                "validation_status": "PENDING_VALIDATION", "accepted": False,
                "reason": "deterministic_provenance_or_freshness_check_failed",
            }
            continue

        quote_start = source.text.find(claim.excerpt)
        before = max_context // 2
        after = max_context - before
        context_start = max(0, quote_start - before)
        context_end = min(len(source.text), quote_start + len(claim.excerpt) + after)
        payload.append({
            "claim_id": claim.id,
            "field": claim.field,
            "value": claim.value,
            "quoted_excerpt": claim.excerpt,
            "bounded_source_context": source.text[context_start:context_end],
        })

    if not payload:
        return {"status": "BLOCKED", "reason": "no_claims_passed_deterministic_checks",
                "decisions": list(pending.values())}
    try:
        model_result = await llm.validate_evidence_payload(payload)
    except Exception:
        model_result = {"status": "ERROR", "reason": "validator_unavailable", "verdicts": {}}
    if model_result.get("status") != "OK":
        for item in payload:
            pending[item["claim_id"]] = {
                "claim_id": item["claim_id"], "verdict": "PENDING_VALIDATION", "accepted": False,
                "validation_status": "PENDING_VALIDATION",
                "reason": model_result.get("reason") or str(model_result.get("status") or "validation_unavailable"),
            }
        return {"status": model_result.get("status", "ERROR"),
                "reason": model_result.get("reason"), "decisions": list(pending.values())}

    verdicts = model_result.get("verdicts") or {}
    for item in payload:
        claim_id = item["claim_id"]
        verdict = verdicts.get(claim_id, "UNCLEAR")
        pending[claim_id] = {
            "claim_id": claim_id,
            "verdict": verdict,
            "validation_status": ("PENDING_VALIDATION" if verdict == "UNCLEAR" else verdict),
            "accepted": verdict == "SUPPORTED" and deterministic.get(claim_id, False),
            "reason": ("deterministic evidence and Gemini support" if verdict == "SUPPORTED"
                       else "model did not establish support"),
            "claim_status_unchanged": claim_records[claim_id].status,
        }
    return {"status": "OK", "reason": None, "decisions": list(pending.values())}


async def extract_grounded_llm_claims(page, *, org_id: str, company_id: str,
                                      company_domain: str, company_name: str,
                                      llm, allow_llm: bool = False) -> dict:
    """Collect opt-in proposals; deterministic extraction must corroborate their meaning."""
    if not allow_llm or not getattr(llm, "is_configured", False):
        return {"claims": [], "sources": [], "issues": []}
    timestamp = next((c.get("fetched_at") for c in page.claims if c.get("fetched_at")), None)
    if not timestamp:
        return {"claims": [], "sources": [], "issues": ["LLM extraction skipped: source retrieval time unavailable"]}
    reply = await llm.agenerate(
        "Return JSON array only. Each item has field, value, exact_verbatim_quote. Use company facts only; quote exact visible text.",
        page.text[:15000],
    )
    if not reply:
        return {"claims": [], "sources": [], "issues": ["LLM extraction unavailable"]}
    try:
        items = json.loads(reply)
    except (ValueError, TypeError):
        return {"claims": [], "sources": [], "issues": ["LLM extraction returned invalid JSON"]}
    if not isinstance(items, list):
        return {"claims": [], "sources": [], "issues": ["LLM extraction returned invalid proposals"]}
    from bs4 import BeautifulSoup
    from tools.page_facts import extract_claims
    issues = []
    accepted = []
    fields = {"entity_type", "city", "operating_city", "industry", "business_type", "operation"}
    attribution = re.compile(r"\b(?:we|our)\b", re.I)
    reject = re.compile(r"\b(?:not|never|no longer|used to|plan to|customer of|client of|partnering with|hiring for)\b", re.I)
    url = page.final_url or page.url
    for item in items[:50]:
        if not isinstance(item, dict):
            issues.append("LLM proposal rejected: invalid record")
            continue
        field, value, quote = item.get("field"), item.get("value"), item.get("exact_verbatim_quote")
        if (field not in fields or not isinstance(value, str) or not value.strip()
                or not isinstance(quote, str) or not quote or len(quote) > 2000
                or quote not in page.text or value.casefold() not in quote.casefold()
                or reject.search(quote)
                or not (attribution.search(quote) or (company_name and company_name.casefold() in quote.casefold()))):
            issues.append("LLM proposal rejected: source or attribution check")
            continue
        proposals = extract_claims(url, BeautifulSoup("", "html.parser"), [], quote, timestamp)
        if not any(p.get("field") == field and p.get("value", "").casefold() == value.casefold() for p in proposals):
            issues.append("LLM proposal rejected: deterministic attribution not established")
            continue
        accepted.append({"field": field, "value": value, "passage": quote,
                         "source_url": url, "fetched_at": timestamp, "method": "llm_grounded"})
    class EvidencePage:
        pass
    evidence_page = EvidencePage()
    evidence_page.url, evidence_page.final_url, evidence_page.text = page.url, page.final_url, page.text
    evidence_page.claims = accepted
    result = build_page_evidence([evidence_page], org_id=org_id, company_id=company_id, company_domain=company_domain)
    result["issues"].extend(issues)
    result["claims"] = [claim for claim in result["claims"] if claim["status"] == "VERIFIED"]
    return result
