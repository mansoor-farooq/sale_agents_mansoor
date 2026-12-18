from main import split_crawl_not_read


def test_404_probes_are_reported_separately_not_as_unread():
    summary = {"not_read": [
        {"url": "https://x.test/contact", "outcome": "NOT_FOUND"},
        {"url": "https://x.test/about", "outcome": "NOT_FOUND"},
        {"url": "https://x.test/team", "outcome": "NOT_FOUND"},
    ]}
    assert split_crawl_not_read(summary) == (0, 3, 0)


def test_unparsed_documents_are_a_separate_note_not_unread():
    summary = {"not_read": [{"url": "https://x.test/profile.pdf", "outcome": "UNSUPPORTED_CONTENT"}]}
    assert split_crawl_not_read(summary) == (0, 0, 1)


def test_real_failures_still_count_as_unread():
    summary = {"not_read": [
        {"url": "https://x.test/a", "outcome": "NOT_FOUND"},
        {"url": "https://x.test/b", "outcome": "ROBOTS_DISALLOWED"},
        {"url": "https://x.test/c.pdf", "outcome": "UNSUPPORTED_CONTENT"},
        {"url": "https://x.test/d", "outcome": "TIMEOUT"},
    ]}
    assert split_crawl_not_read(summary) == (2, 1, 1)


def test_empty_summary():
    assert split_crawl_not_read({}) == (0, 0, 0)
