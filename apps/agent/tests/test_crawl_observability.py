from __future__ import annotations

import asyncio

from tools import crawler
from tools.crawl_policy import CrawlPolicy
from tools.scraper import ScrapedPage


def test_crawl_summary_and_log_report_elapsed_time_pages_and_status(monkeypatch):
    events: list[tuple[str, dict[str, object]]] = []

    class RecordingLogger:
        def info(self, event: str, **fields: object) -> None:
            events.append((event, fields))

    async def fetch(url: str, **_kwargs: object) -> ScrapedPage:
        return ScrapedPage(url=url, final_url=url, status_code=200)

    monkeypatch.setattr(crawler, "logger", RecordingLogger())
    result = asyncio.run(
        crawler.crawl_site(
            "https://example.test/",
            fetch=fetch,
            limits=crawler.CrawlLimits(max_pages=1, max_seconds=5),
        )
    )

    summary = result.summary()
    assert summary["pages"] == 1
    assert summary["status"] == "OK"
    assert isinstance(summary["duration_ms"], int)
    assert summary["duration_ms"] >= 0
    assert events == [("website_crawl_completed", {
        "duration_ms": summary["duration_ms"],
        "pages": 1,
        "status": "OK",
        "not_read": 0,
        "stopped_because": None,
    })]


def test_policy_block_is_measured_as_not_crawled(monkeypatch):
    events: list[dict[str, object]] = []

    class RecordingLogger:
        def info(self, _event: str, **fields: object) -> None:
            events.append(fields)

    monkeypatch.setattr(crawler, "logger", RecordingLogger())
    monkeypatch.setattr(
        crawler.crawl_policy,
        "check_url",
        lambda _url: (CrawlPolicy.MANUAL_OR_LICENSED_ONLY, "manual_only"),
    )
    result = asyncio.run(crawler.crawl_site("https://blocked.test/"))

    assert result.summary()["pages"] == 0
    assert result.summary()["status"] == "NOT_CRAWLED"
    assert isinstance(result.summary()["duration_ms"], int)
    assert events[0]["status"] == "NOT_CRAWLED"
