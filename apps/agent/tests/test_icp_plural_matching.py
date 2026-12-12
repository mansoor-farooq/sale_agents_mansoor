from datetime import datetime, timedelta, timezone

from tools.claims import ClaimRecord
from tools.eligibility import IcpPolicy, evaluate_eligibility


def _claim(field: str, value: str, now: datetime) -> ClaimRecord:
    return ClaimRecord(
        id=f"{field}-{value}",
        org_id="org",
        company_id="company",
        subject_id="company",
        subject_type="COMPANY",
        field=field,
        value=value,
        source_document_id="source",
        excerpt=value,
        basis="OBSERVED",
        source_url="https://company.example/about",
        source_content_hash="hash",
        retrieved_at=now - timedelta(minutes=1),
        observed_at=None,
        valid_until=now + timedelta(days=30),
        ttl_days=30,
        status="VERIFIED",
        reason="test source",
    )


def test_simple_singular_plural_terms_match_without_changing_claim_values():
    now = datetime.now(timezone.utc)
    claims = [
        _claim("company.entity_type", "Company", now),
        _claim("company.city", "Karachi", now),
        _claim("company.industry", "beverage", now),
        _claim("company.operation", "export", now),
    ]
    decision = evaluate_eligibility(
        org_id="org",
        company_id="company",
        claims=claims,
        policy=IcpPolicy(
            id="karachi-v3",
            version=3,
            confirmed=True,
            cities=["Karachi"],
            industries=["beverages"],
            business_types=[],
            target_services=["WMS"],
            operational_terms=["exports"],
        ),
        exclusion_checked=True,
        now=now,
    )
    rules = {rule.rule_id: rule for rule in decision.rules}
    assert rules["E4"].result == "PASS"
    assert rules["E6"].result == "PASS"
    assert [claim.value for claim in claims if claim.field == "company.industry"] == ["beverage"]
    assert [claim.value for claim in claims if claim.field == "company.operation"] == ["export"]


def test_spice_and_biscuit_forms_match_confirmed_industry_terms():
    now = datetime.now(timezone.utc)
    claims = [
        _claim("company.entity_type", "Company", now),
        _claim("company.industry", "spice", now),
        _claim("company.industry", "biscuit", now),
        _claim("company.operation", "packaging", now),
    ]
    decision = evaluate_eligibility(
        org_id="org",
        company_id="company",
        claims=claims,
        policy=IcpPolicy(
            id="fmcg-v3",
            version=3,
            confirmed=True,
            industries=["spices", "biscuits"],
            target_services=["WMS"],
            operational_terms=["packagings"],
        ),
        exclusion_checked=True,
        now=now,
    )
    rules = {rule.rule_id: rule for rule in decision.rules}
    assert rules["E4"].result == "PASS"
    assert rules["E6"].result == "PASS"
