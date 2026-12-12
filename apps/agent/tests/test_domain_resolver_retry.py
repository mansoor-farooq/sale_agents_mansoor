from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

from tools.domain_resolver import resolve_official_domain
from tools.scraper import BLOCKED, NETWORK_ERROR, OK, ROBOTS_DISALLOWED, ScrapedPage


class MemoryCache:
    def __init__(self):
        self.values = {}

    def get(self, namespace, key):
        return self.values.get((namespace, key))

    def set(self, namespace, key, value, ttl_seconds=None):
        self.values[(namespace, key)] = value


def _company():
    return {
        "name": "Alpha Foods",
        "primary_source": "LAYER_L_WIKIDATA",
        "website": "https://alphafoods.pk/",
    }


def _strong_page():
    return ScrapedPage(
        url="https://alphafoods.pk/",
        final_url="https://alphafoods.pk/",
        outcome=OK,
        title="Alpha Foods",
        text="Alpha Foods makes food products.",
        raw_html='<meta property="og:site_name" content="Alpha Foods">',
    )


def test_transient_domain_fetch_retries_once_and_recovers():
    fetch = AsyncMock(
        side_effect=[
            ScrapedPage(url="https://alphafoods.pk/", outcome=NETWORK_ERROR),
            _strong_page(),
        ]
    )
    limiter = AsyncMock()

    result = asyncio.run(
        resolve_official_domain(
            _company(), org_id="org-a", cache=MemoryCache(), rate_limiter=limiter, fetch=fetch
        )
    )

    assert result["status"] == "PASS"
    assert fetch.await_count == 2
    assert limiter.acquire.await_count == 2


def test_hard_block_domain_fetch_is_not_retried():
    for outcome in (ROBOTS_DISALLOWED, BLOCKED):
        fetch = AsyncMock(return_value=ScrapedPage(url="https://alphafoods.pk/", outcome=outcome))
        limiter = AsyncMock()

        result = asyncio.run(
            resolve_official_domain(
                _company(),
                org_id=f"org-{outcome.casefold()}",
                cache=MemoryCache(),
                rate_limiter=limiter,
                fetch=fetch,
            )
        )

        assert result["status"] == "UNKNOWN"
        assert result["reasons"] == [f"page_fetch_{outcome.casefold()}"]
        assert fetch.await_count == 1
        assert limiter.acquire.await_count == 1
