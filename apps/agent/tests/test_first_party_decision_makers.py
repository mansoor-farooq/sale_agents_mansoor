from tools.page_facts import extract_contact_evidence


OBSERVED_AT = "2026-12-12T10:00:00+00:00"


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
