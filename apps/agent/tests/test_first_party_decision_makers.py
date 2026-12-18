from tools.page_facts import extract_contact_evidence
import json


OBSERVED_AT = "2026-12-12T10:00:00+00:00"


def test_jsonld_channels_stay_with_their_person_node():
    people = [
        {"@type": "Person", "name": "Alice Smith", "jobTitle": "Director", "email": "alice@fixture.test", "telephone": "+92 300 1234567"},
        {"@type": "Person", "name": "Robert Jones", "jobTitle": "Manager"},
    ]
    source = json.dumps(people)
    html = f'<script type="application/ld+json">{source}</script>'
    rows = extract_contact_evidence(url="https://fixture.test/team", raw_html=html, text="", observed_at=OBSERVED_AT)
    by_name = {row["value"]: row for row in rows if row["field"] == "person"}
    assert by_name["Alice Smith"].get("business_email") == "alice@fixture.test"
    assert by_name["Alice Smith"].get("work_phone") == "+92 300 1234567"
    assert "business_email" not in by_name["Robert Jones"]
    assert "work_phone" not in by_name["Robert Jones"]


def test_dom_person_does_not_inherit_shared_inbox():
    html = '<div class="team"><h2>Alice Smith</h2><p>Director</p><p>General: info@fixture.test</p></div>'
    rows = extract_contact_evidence(url="https://fixture.test/team", raw_html=html, text="Alice Smith Director General: info@fixture.test", observed_at=OBSERVED_AT)
    person = next(row for row in rows if row["field"] == "person")
    assert "business_email" not in person


def test_inline_first_party_name_and_title_are_grounded_in_same_dom_block():
    html = (
        '<div class="about-section-text">'
        "A visionary entrepreneur, an avowed humanist and a committed philanthropist, "
        "Mr. Sikander Sultan, Chairman, Shan Foods (Pvt.) Ltd, helped pave the way "
        "to success by pioneering in the spice business with a single room operation."
        "</div>"
    )
    text = (
        "A visionary entrepreneur, an avowed humanist and a committed philanthropist, "
        "Mr. Sikander Sultan, Chairman, Shan Foods (Pvt.) Ltd, helped pave the way "
        "to success by pioneering in the spice business with a single room operation."
    )

    contacts = extract_contact_evidence(
        url="https://www.shanfoods.com/about/",
        raw_html=html,
        text=text,
        observed_at=OBSERVED_AT,
    )

    people = [item for item in contacts if item["field"] == "person"]
    assert len(people) == 1
    assert people[0]["value"] == "Sikander Sultan"
    assert people[0]["job_title"] == "Chairman"
    assert people[0]["source_url"] == "https://www.shanfoods.com/about/"
    assert people[0]["observed_at"] == OBSERVED_AT
    assert people[0]["excerpt"] in text


def test_inline_name_and_title_from_separate_dom_blocks_are_not_paired():
    html = (
        "<section><h2>Sikander Sultan</h2></section>"
        "<section><p>Chairman</p></section>"
    )
    text = "Sikander Sultan Chairman"

    contacts = extract_contact_evidence(
        url="https://company.example/about/",
        raw_html=html,
        text=text,
        observed_at=OBSERVED_AT,
    )

    assert not any(item["field"] == "person" for item in contacts)


def test_inline_relation_statement_is_not_emitted_as_decision_maker():
    html = "<p>Mr. Kamran Ali, customer of a manufacturer, attended the event.</p>"
    text = "Mr. Kamran Ali, customer of a manufacturer, attended the event."

    contacts = extract_contact_evidence(
        url="https://company.example/about/",
        raw_html=html,
        text=text,
        observed_at=OBSERVED_AT,
    )

    assert not any(item["field"] == "person" for item in contacts)


def test_campaign_person_keeps_field_level_source_excerpts():
    import asyncio
    from agents.a5_dm_finder import DecisionMakerFinderAgent

    result = asyncio.run(DecisionMakerFinderAgent()._aexecute({
        "config": {"free_only": True},
        "enriched_companies": [{
            "id": "company-1", "_company_key": "fixture.test", "domain": "fixture.test",
            "raw_data": {"website_contacts": [{
                "field": "person", "full_name": "Alice Smith", "job_title": "Director",
                "business_email": "alice@fixture.test", "work_phone": "+1 555 0100",
                "source_url": "https://fixture.test/team",
                "excerpt": "Alice Smith, Director, alice@fixture.test, +1 555 0100",
                "observed_at": OBSERVED_AT,
            }]},
        }],
    }))

    person = result["decision_makers_by_company"]["fixture.test"][0]
    assert set(person["field_evidence"]) == {"person.name", "person.role", "person.email", "person.phone"}
    assert all(item["excerpt"] == "Alice Smith, Director, alice@fixture.test, +1 555 0100"
               for item in person["field_evidence"].values())
