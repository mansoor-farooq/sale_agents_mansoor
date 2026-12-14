from datetime import datetime, timezone

from bench.campaign_output_audit import audit_campaign_result


NOW = datetime(2026, 12, 14, tzinfo=timezone.utc)


def _claim(field, value, excerpt, source_url="https://buyer.example.test/about", **extra):
    return {
        "id": f"{field}-{value}", "field": field, "value": value,
        "excerpt": excerpt, "source_url": source_url, "status": "VERIFIED",
        **extra,
    }


def _result(claims=None, contacts=None):
    return {
        "run_metrics": {"paid_provider_calls": 0, "gemini_calls": 0},
        "companies": [{
            "company_name": "Buyer Co", "resolved_domain": "buyer.example.test",
            "domain_status": "UNKNOWN", "claims": claims or [], "contacts": contacts or [],
        }],
    }


def test_exact_claim_excerpt_is_supported_without_mutating_input():
    excerpt = "Head office is located in Karachi."
    result = _result([_claim("company.city", "Karachi", excerpt)])
    audited = audit_campaign_result(result, {"https://buyer.example.test/about": {"text": excerpt}}, now=NOW)
    assert audited["companies"][0]["claim_results"][0]["status"] == "SUPPORTED"
    assert result["companies"][0]["claims"][0]["status"] == "VERIFIED"


def test_distinct_fresh_values_are_marked_conflict():
    claims = [
        _claim("company.city", "Karachi", "Head office: Karachi."),
        _claim("company.city", "Lahore", "Regional office: Lahore."),
    ]
    pages = {
        "https://buyer.example.test/about": {"text": "Head office: Karachi."},
        "https://buyer.example.test/branches": {"text": "Regional office: Lahore."},
    }
    claims[1]["source_url"] = "https://buyer.example.test/branches"
    audited = audit_campaign_result(_result(claims), pages, now=NOW)
    assert [item["status"] for item in audited["companies"][0]["claim_results"]] == ["CONFLICT", "CONFLICT"]


def test_missing_and_stale_claims_remain_explicit():
    claims = [
        _claim("company.industry", "food", "We make food.", valid_until="2026-12-01T00:00:00+00:00"),
        _claim("company.operation", "manufacturing", "We manufacture goods.", source_url="https://buyer.example.test/missing"),
    ]
    audited = audit_campaign_result(_result(claims), {"https://buyer.example.test/about": {"text": "We make food."}}, now=NOW)
    statuses = [item["status"] for item in audited["companies"][0]["claim_results"]]
    assert statuses == ["STALE", "MISSING"]


def test_foreign_host_claim_is_unverified_even_when_text_matches():
    claim = _claim("company.city", "Karachi", "Karachi office.", "https://other.example.test/about")
    audited = audit_campaign_result(_result([claim]), {claim["source_url"]: {"text": claim["excerpt"]}}, now=NOW)
    item = audited["companies"][0]["claim_results"][0]
    assert item["status"] == "UNVERIFIED"
    assert "host" in item["reason"]


def test_duplicate_contacts_merge_and_keep_only_source_backed_rows():
    contacts = [
        {"field": "email", "value": "sales@buyer.example.test", "source_url": "https://buyer.example.test/contact", "excerpt": "sales@buyer.example.test", "observed_at": "2026-12-14T00:00:00+00:00"},
        {"field": "email", "value": "sales@buyer.example.test", "source_urls": ["https://buyer.example.test/about"], "excerpts": [{"source_url": "https://buyer.example.test/about", "excerpt": "sales@buyer.example.test", "observed_at": "2026-12-14T00:00:00+00:00"}]},
        {"field": "phone", "value": "+92 21 1234567"},
    ]
    pages = {
        "https://buyer.example.test/contact": {"text": "Email sales@buyer.example.test"},
        "https://buyer.example.test/about": {"text": "sales@buyer.example.test"},
    }
    audited = audit_campaign_result(_result(contacts=contacts), pages, now=NOW)
    company = audited["companies"][0]
    assert len(company["contacts"]) == 2
    email = next(item for item in company["contacts"] if item["field"] == "email")
    assert email["status"] == "SUPPORTED"
    assert set(email["source_urls"]) == {"https://buyer.example.test/contact", "https://buyer.example.test/about"}
    assert company["unsourced_contact_count"] == 1
    assert audited["summary"]["source_backed_contact_count"] == 1


def test_audit_is_provider_free_and_reports_ledger_counts():
    result = _result()
    result["run_metrics"] = {"paid_provider_calls": 0, "gemini_calls": 0}
    audited = audit_campaign_result(result, {}, now=NOW)
    assert audited["summary"]["paid_provider_calls"] == 0
    assert audited["summary"]["gemini_calls"] == 0

