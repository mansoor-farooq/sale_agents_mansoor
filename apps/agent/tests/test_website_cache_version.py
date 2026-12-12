import asyncio
from unittest.mock import AsyncMock, patch

from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.crawler import CrawlResult


class SpyCache:
    def __init__(self):
        self.lookups = []

    def get(self, namespace, key):
        self.lookups.append((namespace, key))
        return None

    def set(self, *args, **kwargs):
        return None


def test_contact_analysis_uses_v8_cache_namespace_after_extractor_change():
    cache = SpyCache()
    source = WebsiteAnalyzerSource(cache=cache, rate_limiter=AsyncMock())
    company = EnrichedCompany(
        name="Shan Food Industries",
        website="https://www.shanfoods.com/",
        domain="shanfoods.com",
        source_url="https://www.shanfoods.com/",
        raw_data={"org_id": "org-a"},
    )

    async def empty_crawl(url, **kwargs):
        return CrawlResult(pages=[])

    with patch("sources.layer_g_website.crawl_site", empty_crawl):
        asyncio.run(source.enrich(company, contact_extraction=True))

    assert cache.lookups
    namespace, key = cache.lookups[0]
    assert namespace == "website_analysis"
    assert key.startswith("v8:contacts:org-a:")
    assert not key.startswith("v7:")
