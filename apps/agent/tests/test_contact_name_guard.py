from tools.page_facts import extract_contact_evidence


def test_generic_event_heading_is_not_emitted_as_person():
    html = (
        "<section><h2>International Women's Day</h2>"
        "<p>Our esteemed guest Ayesha Khan, Founder of Oraan.</p></section>"
    )
    text = "International Women's Day Our esteemed guest Ayesha Khan, Founder of Oraan."
    contacts = extract_contact_evidence(
        url="https://tapal.example/",
        raw_html=html,
        text=text,
        observed_at="2026-12-12T08:00:00+00:00",
    )
    assert not any(contact["field"] == "person" for contact in contacts)


def test_real_named_decision_maker_still_emits():
    html = "<section><h2>Ayesha Khan</h2><p>Managing Director</p></section>"
    text = "Ayesha Khan Managing Director"
    contacts = extract_contact_evidence(
        url="https://company.example/team",
        raw_html=html,
        text=text,
        observed_at="2026-12-12T08:00:00+00:00",
    )
    person = [contact for contact in contacts if contact["field"] == "person"]
    assert len(person) == 1
    assert person[0]["value"] == "Ayesha Khan"
    assert person[0]["job_title"] == "Managing Director"
