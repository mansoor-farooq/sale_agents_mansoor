"""Offline regressions for source-backed company-route MX verification."""

import asyncio
from unittest.mock import AsyncMock

from agents.a7_verification import VerificationAgent


def _result(email: str, status: str = "LIKELY_VALID"):
    return {
        "email": email.lower(),
        "status": status,
        "sub_status": "mx_found",
        "mx_found": True,
        "provider": "dns_mx_fallback",
        "checked_at": "2026-12-12T00:00:00+00:00",
    }


def _run(company, dms, monkeypatch):
    verify = AsyncMock(side_effect=lambda email, **_kwargs: _result(email))
    monkeypatch.setattr("agents.a7_verification.verify_email", verify)
    result = asyncio.run(VerificationAgent()._aexecute({
        "config": {"free_only": True},
        "enriched_companies": [company],
        "decision_makers_by_company": {company["_company_key"]: dms},
    }))
    return result, verify


def test_unique_source_backed_company_email_is_mx_checked_free_only(monkeypatch):
    company = {
        "_company_key": "shan.example",
        "raw_data": {
            "website_contacts": [{
                "field": "email",
                "value": "sales@shan.example",
                "source_url": "https://shan.example/contact",
                "excerpts": [{
                    "source_url": "https://shan.example/contact",
                    "excerpt": "Email sales@shan.example",
                    "observed_at": "2026-12-12T00:00:00+00:00",
                }],
            }],
        },
    }
    result, verify = _run(company, [], monkeypatch)

    assert len(result["verification_results"]) == 1
    assert result["verification_results"][0]["contact_type"] == "company"
    assert result["company_email_verifications"][0]["source_url"] == "https://shan.example/contact"
    assert verify.await_args.kwargs["allow_paid"] is False


def test_company_email_already_checked_for_named_dm_is_not_duplicated(monkeypatch):
    company = {
        "_company_key": "tapal.example",
        "raw_data": {
            "website_contacts": [{
                "field": "email",
                "value": "ayesha@tapal.example",
                "source_url": "https://tapal.example/team",
                "excerpts": [{"source_url": "https://tapal.example/team", "excerpt": "ayesha@tapal.example"}],
            }],
        },
    }
    result, verify = _run(company, [{
        "full_name": "Ayesha Khan",
        "business_email": "ayesha@tapal.example",
        "source_url": "https://tapal.example/team",
        "source_type": "LAYER_G_WEBSITE",
    }], monkeypatch)

    assert len(result["verification_results"]) == 1
    assert result["company_email_verifications"] == []
    assert verify.await_count == 1


def test_unsourced_company_email_never_reaches_verifier(monkeypatch):
    company = {
        "_company_key": "unknown.example",
        "raw_data": {
            "website_contacts": [{
                "field": "email",
                "value": "info@unknown.example",
                "source_url": "",
                "excerpts": [],
            }],
        },
    }
    result, verify = _run(company, [], monkeypatch)

    assert result["verification_results"] == []
    assert result["company_email_verifications"] == []
    verify.assert_not_awaited()
