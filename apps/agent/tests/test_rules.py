import asyncio

import pytest
from pydantic import ValidationError

from agents.a2_identity import IdentityResolutionAgent
from agents.a4_opportunity import ServiceOpportunityAgent, enforce_need_status
from agents.a5_dm_finder import DecisionMakerFinderAgent
from agents.a9_sales_intel import SalesIntelligenceAgent
from agents.base import BaseAgent
from models.decision_maker import RawDecisionMaker
from models.enums import AgentStage, EmailStatus, JobStatus, NeedStatus, PersonStatus
from models.evidence import EvidenceRecord
from sources.layer_f_social import is_public_business_page
from tools.email_verify import verify_email


def test_rule1_rejects_empty_source_url():
    with pytest.raises(ValidationError):
        RawDecisionMaker(full_name="Ali Raza", source_url="")

    with pytest.raises(ValidationError):
        EvidenceRecord(
            signal="Needs ERP",
            signal_type="DIRECT_STATEMENT",
            source_url="   ",
            source_type="LAYER_G_WEBSITE",
        )


def test_rule2_confirmed_only_with_direct_signal_type():
    assert enforce_need_status(NeedStatus.CONFIRMED, ["TAX_REGISTRY"]) == NeedStatus.PROBABLE
    assert enforce_need_status(NeedStatus.CONFIRMED, ["WEBSITE_ANALYSIS"]) == NeedStatus.PROBABLE
    assert enforce_need_status(NeedStatus.CONFIRMED, ["JOB_POSTING_SPECIFIC"]) == NeedStatus.CONFIRMED
    assert enforce_need_status(NeedStatus.CONFIRMED, ["TENDER_RFP"]) == NeedStatus.CONFIRMED


def test_rule3_retry_exhaustion_preserves_stage_results_and_marks_review_required():
    class FailingAgent(BaseAgent):
        name = "research"
        stage = AgentStage.RESEARCH

        def _execute(self, state):
            raise RuntimeError("transient network error")

    agent = FailingAgent(max_retries=3, retry_delay_seconds=0.0)
    out = agent.run(
        {
            "campaign_id": "c1",
            "stage_results": {"discovery": {"status": "COMPLETED"}},
            "errors": [],
        }
    )

    assert out["status"] == JobStatus.FAILED_REVIEW_REQUIRED.value
    assert out["failed_review_required"] is True
    assert out["should_fail"] is True
    assert "discovery" in out["stage_results"]
    assert out["retry_metadata"]["research"]["attempts"] == 3
    assert len(out["errors"]) == 1


def test_rule4_social_rejects_personal_profiles():
    assert is_public_business_page("https://www.facebook.com/profile.php?id=1000123") is False
    assert is_public_business_page("https://www.facebook.com/IndusCarePharmaOfficial") is True
    assert is_public_business_page("https://www.instagram.com/induscare.pk/") is True


def test_rule5_identity_resolution_dedup_domain_and_fuzzy_name():
    agent = IdentityResolutionAgent()
    result = asyncio.run(
        agent.arun(
            {
                "org_id": "",
                "raw_companies": [
                    {
                        "name": "Indus Care Pharmaceuticals (Pvt.) Ltd.",
                        "website": "https://www.induscarepharma.com.pk",
                        "city": "Karachi",
                        "source_url": "https://induscarepharma.com.pk",
                    },
                    {
                        "name": "Indus Care Pharma",
                        "website": "http://induscarepharma.com.pk/contact",
                        "city": "Karachi",
                        "source_url": "https://kcci.com.pk/indus",
                    },
                    {
                        "name": "Indus Care Pharmaceuticals Limited",
                        "city": "Karachi",
                        "source_url": "https://fbr.gov.pk/indus",
                    },
                    {
                        "name": "Al-Noor Textiles Pvt Ltd",
                        "website": "https://alnoortextiles.pk",
                        "city": "Karachi",
                        "source_url": "https://alnoortextiles.pk",
                    },
                ],
                "stage_results": {},
                "errors": [],
            }
        )
    )

    assert len(result["deduplicated_companies"]) == 2
    assert result["stage_results"]["identity_resolve"]["skipped_duplicates"] == 2


def test_rule6_evaluates_all_active_services_without_industry_lockin():
    agent = ServiceOpportunityAgent()
    out = asyncio.run(
        agent.arun(
            {
                "enriched_companies": [
                    {
                        "_company_key": "alnoortextiles.pk",
                        "name": "Al-Noor Textiles",
                        "is_sales_tax_registered": True,
                        "has_website": False,
                        "has_warehouse": True,
                    }
                ],
                "evidences_by_company": {
                    "alnoortextiles.pk": [
                        {
                            "service": "WMS",
                            "signal": "Hiring warehouse inventory officer",
                            "signal_type": "JOB_POSTING_SPECIFIC",
                            "source_url": "https://rozee.pk/job/1",
                        }
                    ]
                },
                "stage_results": {},
                "errors": [],
            }
        )
    )

    opps = out["opportunities_by_company"]["alnoortextiles.pk"]
    services = {o["service"] for o in opps}
    assert {"WMS", "FBR_INVOICING"}.issubset(services)
    # An unobserved website is not evidence that the company needs one.
    assert "WEBSITE_DEV" not in services


def test_rule7_fallback_dm_and_honest_email_verification(monkeypatch):
    monkeypatch.setattr("config.settings.ZEROBOUNCE_API_KEY", "")
    monkeypatch.setattr("tools.email_verify._check_mx_sync", lambda domain: (True, "mx_found"))

    dm_agent = DecisionMakerFinderAgent()
    dm_out = asyncio.run(
        dm_agent.arun(
            {
                "enriched_companies": [
                    {
                        "_company_key": "sample.pk",
                        "name": "Sample Traders",
                        "website": "https://sample.pk",
                        "main_email": "info@sample.pk",
                        "main_phone": "+92-300-1112233",
                        "source_url": "https://sample.pk",
                    }
                ],
                "stage_results": {},
                "errors": [],
            }
        )
    )
    dms = dm_out["decision_makers_by_company"]["sample.pk"]
    assert len(dms) == 1
    assert dms[0]["is_fallback_route"] is True
    assert dms[0]["full_name"] is None
    assert dms[0]["person_status"] == PersonStatus.UNVERIFIED.value

    verify_res = asyncio.run(verify_email("info@sample.pk"))
    assert verify_res["status"] == EmailStatus.LIKELY_VALID.value
    assert verify_res["status"] != EmailStatus.VERIFIED.value


def test_rule8_sales_intel_insufficient_evidence_guard():
    agent = SalesIntelligenceAgent()
    intel = asyncio.run(
        agent.generate_for_company(
            company={"name": "No Evidence Corp"},
            lead={"primary_service": "ERP_INTEGRATION"},
            dms=[],
            evidences=[],
        )
    )
    assert intel.recommendedOpeningPitch == "Insufficient evidence to generate pitch"
    assert intel.grounded_in_evidence is False
