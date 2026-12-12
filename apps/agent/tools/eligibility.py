"""Pure Phase 2 gate. Scores, search filters and model confidence are not inputs."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import Field, model_validator

from tools.claims import ClaimRecord, EvidenceModel, normalized, stable_id


class IcpPolicy(EvidenceModel):
    id: str = "UNCONFIRMED"
    version: int = Field(default=1, ge=1)
    confirmed: bool = False
    cities: list[str] = Field(default_factory=list)
    industries: list[str] = Field(default_factory=list)
    business_types: list[str] = Field(default_factory=list)
    target_services: list[str] = Field(default_factory=list)
    operational_terms: list[str] = Field(default_factory=list)
    min_employees: int | None = Field(default=None, ge=0)
    max_employees: int | None = Field(default=None, ge=0)
    named_person_required: bool | None = None
    target_roles: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def valid_size_range(self):
        if self.min_employees is not None and self.max_employees is not None and self.min_employees > self.max_employees:
            raise ValueError("min_employees exceeds max_employees")
        return self


class RuleDecision(EvidenceModel):
    rule_id: str
    result: Literal["PASS", "FAIL", "UNKNOWN"]
    claim_ids: list[str] = Field(default_factory=list)
    reason: str


class EligibilityDecision(EvidenceModel):
    id: str
    org_id: str
    company_id: str
    icp_id: str
    icp_version: int
    outcome: Literal["ACCEPTED", "NEEDS_EVIDENCE", "REJECTED"]
    rules: list[RuleDecision]
    decided_at: datetime
    expires_at: datetime


COMPANY_FIT_RULE_IDS = frozenset({"E0", "E1", "E3", "E4", "E4B", "E5", "E6", "E8"})
COMPANY_FIT_EVIDENCE_FIELDS = frozenset({
    "company.entity_type", "company.city", "company.industry", "company.business_type",
    "company.employees", "company.operation",
})


def _simple_term_key(value: str) -> str:
    """Compare simple singular/plural nouns without changing the observed claim."""
    term = normalized(value)
    if " " in term or len(term) <= 3:
        return term
    if term.endswith("s") and not term.endswith(("ss", "us", "is")):
        return term[:-1]
    return term


def evaluate_company_fit(decision: EligibilityDecision) -> dict[str, object]:
    """Return a contact-independent fit result from an already validated shadow decision.

    Contact rule E7 and incomplete exclusion-list rule E2 are not company-fit
    facts. An exact suppression E2 FAIL remains a hard block for contact work.
    """
    rules = []
    for rule in decision.rules:
        if rule.rule_id not in COMPANY_FIT_RULE_IDS:
            continue
        if rule.rule_id == "E8" and rule.result == "UNKNOWN" and rule.reason.startswith("Conflicting current evidence: "):
            conflicts = {field.strip() for field in rule.reason.partition(":")[2].split(",")}
            if conflicts and not conflicts.intersection(COMPANY_FIT_EVIDENCE_FIELDS):
                rule = rule.model_copy(update={"result": "PASS", "reason": "Company-fit evidence has no conflicts"})
        rules.append(rule)
    by_id = {rule.rule_id: rule for rule in decision.rules}
    suppressed = by_id.get("E2") is not None and by_id["E2"].result == "FAIL"
    if suppressed or any(rule.result == "FAIL" for rule in rules):
        status = "REJECTED"
    elif not rules or any(rule.result == "UNKNOWN" for rule in rules):
        status = "NEEDS_EVIDENCE"
    else:
        status = "PASS"
    return {
        "status": status,
        "contact_extraction_allowed": status == "PASS" and not suppressed,
        "suppressed": suppressed,
        "rules": [rule.model_dump(mode="json") for rule in rules],
    }


def evaluate_eligibility(*, org_id: str, company_id: str, claims: list[ClaimRecord],
                         policy: IcpPolicy, exclusion_checked: bool, excluded: bool = False,
                         now: datetime | None = None) -> EligibilityDecision:
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        raise ValueError("now must have a timezone")
    current = [c for c in claims if c.org_id == org_id and c.company_id == company_id
               and c.status == "VERIFIED" and c.basis == "OBSERVED" and c.valid_until
               and c.valid_until > now and c.retrieved_at <= now
               and (c.observed_at is None or c.observed_at <= now)]
    rules: list[RuleDecision] = []
    used: dict[str, ClaimRecord] = {}
    conflicts: set[str] = set()

    def select(field: str, subject_id: str = company_id) -> list[ClaimRecord]:
        found = [c for c in current if c.field == field and c.subject_id == subject_id]
        multi_fields = {"company.operating_city", "company.industry", "company.business_type", "company.operation"}
        if field not in multi_fields and len({normalized(c.value) for c in found}) > 1:
            conflicts.add(field)
            return []
        return found

    def add(rule_id: str, result: str, reason: str, evidence: list[ClaimRecord] | None = None):
        evidence = evidence or []
        for claim in evidence:
            used[claim.id] = claim
        rules.append(RuleDecision(rule_id=rule_id, result=result, reason=reason, claim_ids=[c.id for c in evidence]))

    add("E0", "PASS" if policy.confirmed else "UNKNOWN", "Confirmed ICP" if policy.confirmed else "ICP needs owner confirmation")
    entity = select("company.entity_type")
    entity_values = {normalized(claim.value) for claim in entity}
    explicitly_excluded = entity_values.intersection({
        "closed_business", "dissolved_business", "non_operating_business",
        "directory", "listing", "catalog",
    })
    if explicitly_excluded:
        add("E1", "FAIL", "Explicitly excluded business status", entity)
    else:
        operation = select("company.operation")
        if operation and entity:
            add("E1", "PASS", "Current first-party operation evidence", operation)
        else:
            reason = (
                "Schema type does not prove current operation" if entity and not operation
                else "Missing explicit entity classification" if operation and not entity
                else "Missing current operation evidence"
            )
            add("E1", "UNKNOWN", reason)
    add("E2", "FAIL" if excluded else ("PASS" if exclusion_checked else "UNKNOWN"),
        "Excluded or suppressed" if excluded else ("Exclusions checked" if exclusion_checked else "Exclusion lists not checked"))

    def match(rule_id: str, field: str, wanted: list[str]):
        if not wanted:
            add(rule_id, "PASS" if policy.confirmed else "UNKNOWN", "Unconstrained by confirmed ICP" if policy.confirmed else "Targeting not confirmed")
            return
        observed = select(field)
        if field == "company.city" and "company.city" not in conflicts:
            observed += select("company.operating_city")
        if not observed:
            add(rule_id, "UNKNOWN", "Missing current " + field + " evidence")
        else:
            wanted_keys = {_simple_term_key(v) for v in wanted}
            matching = [c for c in observed if _simple_term_key(c.value) in wanted_keys]
            add(rule_id, "PASS" if matching else "FAIL", "Matches ICP" if matching else "Outside ICP", matching or observed)

    match("E3", "company.city", policy.cities)
    match("E4", "company.industry", policy.industries)
    if policy.business_types:
        match("E4B", "company.business_type", policy.business_types)
    if policy.min_employees is None and policy.max_employees is None:
        add("E5", "PASS" if policy.confirmed else "UNKNOWN", "Size is not required" if policy.confirmed else "Size policy not confirmed")
    else:
        employees = select("company.employees")
        if not employees or not employees[0].value.isdecimal():
            add("E5", "UNKNOWN", "Observed employee count is missing or invalid")
        else:
            count = int(employees[0].value)
            fits = ((policy.min_employees is None or count >= policy.min_employees)
                    and (policy.max_employees is None or count <= policy.max_employees))
            add("E5", "PASS" if fits else "FAIL", "Size in scope" if fits else "Size outside ICP", employees)
    operational = [c for c in current if c.field == "company.operation" and c.subject_id == company_id
                   and _simple_term_key(c.value) in {_simple_term_key(v) for v in policy.operational_terms}]
    if not policy.target_services or not policy.operational_terms:
        add("E6", "UNKNOWN", "Service-fit policy not defined")
    else:
        add("E6", "PASS" if operational else "UNKNOWN", "Observed operational fit" if operational else "Operational-fit evidence missing", operational)

    reachable: list[ClaimRecord] = []
    if policy.named_person_required is False:
        reachable = select("company.email") or select("company.phone")
    if policy.named_person_required is not None and policy.target_roles:
        for subject_id in sorted({c.subject_id for c in current if c.subject_type == "PERSON"}):
            role = select("person.role", subject_id)
            phone = select("person.phone", subject_id)
            if (role and role[0].observed_at is not None and phone
                    and normalized(role[0].value) in {normalized(v) for v in policy.target_roles}):
                reachable = [*role, *phone]
                break
    # Person email needs a separate mailbox-verification event, not another web quote.
    add("E7", "PASS" if reachable else "UNKNOWN", "Supported contact route" if reachable else "Current role/contact or contact policy missing", reachable)
    add("E8", "UNKNOWN" if conflicts else "PASS", "Conflicting current evidence: " + ", ".join(sorted(conflicts)) if conflicts else "Used claims are current and non-conflicting")
    outcome = "REJECTED" if any(r.result == "FAIL" for r in rules) else (
        "NEEDS_EVIDENCE" if any(r.result == "UNKNOWN" for r in rules) else "ACCEPTED")
    expires = min((c.valid_until for c in used.values() if c.valid_until), default=now)
    return EligibilityDecision(id=stable_id(org_id, company_id, policy.id, policy.version, now, [r.model_dump() for r in rules]),
        org_id=org_id, company_id=company_id, icp_id=policy.id, icp_version=policy.version,
        outcome=outcome, rules=rules, decided_at=now, expires_at=expires)
