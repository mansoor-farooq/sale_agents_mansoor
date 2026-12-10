from __future__ import annotations

import re
from typing import Any

from tools.crawler import CrawlLimits, crawl_site
from tools.scraper import scrape_url

_OFFER_SUBPATHS = ("/services", "/solutions", "/products", "/integrations", "/apps", "/offers")
_STOP_HEADINGS = frozenset({"home", "about", "about us", "contact", "contact us", "menu", "blog", "careers"})


def _slug_code(title: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", title.strip().upper()).strip("_")
    return (cleaned[:40] or "CUSTOM_OFFER")


def extract_offers_from_pages(pages: list[Any]) -> list[dict[str, Any]]:
    """Convert crawled own-website pages into ServiceConfig-compatible offer records."""
    offers: list[dict[str, Any]] = []
    seen_codes: set[str] = set()

    for page in pages:
        md = getattr(page, "clean_markdown", "") or getattr(page, "text", "") or ""
        src_url = getattr(page, "final_url", "") or getattr(page, "url", "")
        if not md or not src_url:
            continue
        for raw_line in md.splitlines():
            line = raw_line.strip()
            if not (line.startswith("# ") or line.startswith("## ")):
                continue
            title = line.lstrip("#").strip()
            if len(title) < 4 or len(title) > 80 or title.lower() in _STOP_HEADINGS:
                continue
            code = _slug_code(title)
            if code in seen_codes:
                continue
            seen_codes.add(code)
            kw = [w.lower() for w in re.findall(r"[A-Za-z0-9]{3,}", title)]
            offers.append(
                {
                    "code": code,
                    "name": title,
                    "keywords": list(dict.fromkeys(kw)),
                    "source_url": src_url,
                }
            )
    return offers


async def sync_offers_from_website(
    website_url: str,
    *,
    fetch: Any = scrape_url,
    max_pages: int = 8,
) -> list[dict[str, Any]]:
    """Crawl the organization's own website to extract live offers, apps, integrations, and services."""
    url = (website_url or "").strip()
    if not url:
        return []
    crawl = await crawl_site(
        url,
        fetch=fetch,
        guess_paths=_OFFER_SUBPATHS,
        limits=CrawlLimits(max_pages=max_pages, max_depth=1, max_seconds=30.0),
    )
    if not crawl.pages:
        return []
    return extract_offers_from_pages(crawl.pages)
