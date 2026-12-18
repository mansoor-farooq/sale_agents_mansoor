import asyncio

from agents.a5_dm_finder import DecisionMakerFinderAgent
from tools.page_facts import extract_contact_evidence, merge_contact_evidence


OBSERVED_AT = "2026-12-14T10:00:00+00:00"


def test_manager_contact_channels_are_kept_only_from_same_dom_block():
    html = (
        '<section><h2>Ayesha Khan</h2><p>Operations Manager</p>'
        '<a href="mailto:ayesha.khan@buyer.example">ayesha.khan@buyer.example</a>'
        '<a href="tel:021-35053076">021-35053076</a></section>'
    )
    text = "Ayesha Khan Operations Manager ayesha.khan@buyer.example 021-35053076"
    observations = extract_contact_evidence(
        url="https://buyer.example/team",
        raw_html=html,
        text=text,
        observed_at=OBSERVED_AT,
    )
    people = merge_contact_evidence([item for item in observations if item["field"] == "person"])
    assert len(people) == 1
    assert people[0]["full_name"] == "Ayesha Khan"
    assert people[0]["job_title"] == "Operations Manager"
    assert people[0]["business_email"] == "ayesha.khan@buyer.example"
    assert people[0]["work_phone"] == "021-35053076"


def test_manager_name_and_title_in_separate_blocks_is_not_paired():
    html = "<section><h2>Ayesha Khan</h2></section><section><p>Operations Manager</p></section>"
    text = "Ayesha Khan Operations Manager"
    observations = extract_contact_evidence(
        url="https://buyer.example/team",
        raw_html=html,
        text=text,
        observed_at=OBSERVED_AT,
    )
    assert not any(item["field"] == "person" for item in observations)


def test_named_manager_is_fallback_when_no_executive_is_observed():
    state = {
        "config": {"free_only": True},
        "enriched_companies": [{
            "_company_key": "buyer.example",
            "name": "Buyer Co",
            "id": "company-1",
            "website": "https://buyer.example/team",
            "raw_data": {"website_contacts": [{
                "field": "person",
                "value": "Ayesha Khan",
                "full_name": "Ayesha Khan",
                "job_title": "Operations Manager",
                "business_email": "ayesha@buyer.example",
                "work_phone": "021-35053076",
                "source_url": "https://buyer.example/team",
                "excerpt": "Ayesha Khan Operations Manager ayesha@buyer.example 021-35053076",
                "observed_at": OBSERVED_AT,
            }]},
        }],
        "stage_results": {},
    }
    result = asyncio.run(DecisionMakerFinderAgent()._aexecute(state))
    dm = result["decision_makers_by_company"]["buyer.example"][0]
    assert dm["full_name"] == "Ayesha Khan"
    assert dm["is_fallback_route"] is True
    assert dm["fallback_channel"] == "manager_contact"
    assert dm["source_type"] == "LAYER_G_WEBSITE_MANAGER_FALLBACK"
    assert dm["business_email"] == "ayesha@buyer.example"
    assert dm["work_phone"] == "021-35053076"


def test_manager_does_not_override_named_executive():
    state = {
        "config": {"free_only": True},
        "enriched_companies": [{
            "_company_key": "buyer.example",
            "name": "Buyer Co",
            "id": "company-1",
            "website": "https://buyer.example/team",
            "raw_data": {"website_contacts": [
                {
                    "field": "person", "value": "Ayesha Khan", "full_name": "Ayesha Khan",
                    "job_title": "Operations Manager", "source_url": "https://buyer.example/team",
                    "excerpt": "Ayesha Khan Operations Manager", "observed_at": OBSERVED_AT,
                },
                {
                    "field": "person", "value": "Bilal Ahmed", "full_name": "Bilal Ahmed",
                    "job_title": "Managing Director", "source_url": "https://buyer.example/team",
                    "excerpt": "Bilal Ahmed Managing Director", "observed_at": OBSERVED_AT,
                },
            ]},
        }],
        "stage_results": {},
    }
    result = asyncio.run(DecisionMakerFinderAgent()._aexecute(state))
    dms = result["decision_makers_by_company"]["buyer.example"]
    assert {dm["full_name"] for dm in dms} == {"Ayesha Khan", "Bilal Ahmed"}
    manager = next(dm for dm in dms if dm["full_name"] == "Ayesha Khan")
    assert manager["is_fallback_route"] is False

