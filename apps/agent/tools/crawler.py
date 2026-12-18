"""Bounded same-site crawl on top of scraper.scrape_url.

The fetcher enforces source policy, robots.txt and per-domain pacing. This module adds
budgets, URL de-duplication, pagination, retries, and a record of everything it did not
read, so a gap in the data is visible instead of silent.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone
import html
import re
import structlog
import time
from urllib.parse import parse_qsl, unquote, urlencode, urljoin, urlparse, urlunparse
from xml.etree import ElementTree

from config import settings
from tools import crawl_policy, scraper
from tools.scraper import ScrapedPage

_TRACKING_PARAMS = re.compile(r"^(utm_.*|fbclid|gclid|mc_cid|mc_eid|ref)$", re.I)
_SKIP_PATH = re.compile(r"/(log-?in|log-?out|sign-?in|sign-?up|register|cart|checkout|account|my-account|wp-admin|wp-login)", re.I)
_ASSET = re.compile(r"\.(jpe?g|png|gif|webp|svg|ico|css|js|mp4|mp3|woff2?|ttf|zip|rar|exe)$", re.I)
_DOCUMENT = re.compile(r"\.(pdf|docx?|xlsx?|pptx?|csv)$", re.I)
_PRIORITY = ("contact", "about", "team", "leadership", "management", "director", "branch",
             "location", "warehouse", "distribut", "company", "profile", "product", "solution")
_TRANSIENT = (scraper.NETWORK_ERROR, scraper.HTTP_ERROR, scraper.RATE_LIMITED)
_REFUSING = (scraper.ROBOTS_DISALLOWED, scraper.BLOCKED, scraper.CAPTCHA, scraper.RATE_LIMITED)
_INCOMPLETE = _TRANSIENT + (
    scraper.ROBOTS_DISALLOWED,
    scraper.BLOCKED,
    scraper.CAPTCHA,
    "CIRCUIT_OPEN",
    "POLICY_BLOCKED",
    "OFFICIAL_HOST_REDIRECT",
    "OFF_SITE_REDIRECT",
)
MAX_RETRY_WAIT_SEC = 30.0
logger = structlog.get_logger()


def excluded_path(url: str, markers: tuple[str, ...]) -> bool:
    path = unquote(urlparse(url).path).casefold()
    words = re.findall(r"[a-z0-9]+", path)
    return any(word.startswith(marker.strip("/").casefold()) for marker in markers for word in words)


@dataclass
class CrawlLimits:
    max_pages: int = 20
    max_depth: int = 2
    max_seconds: float = 90.0
    max_retries: int = 2
    backoff_sec: float = 1.0
    concurrency: int = 2

    @classmethod
    def from_settings(cls) -> CrawlLimits:
        return cls(
            max_pages=settings.SCRAPER_MAX_PAGES,
            max_depth=settings.SCRAPER_MAX_DEPTH,
            max_seconds=settings.SCRAPER_MAX_SECONDS,
            max_retries=settings.SCRAPER_MAX_RETRIES,
        )


@dataclass
class CrawlResult:
    pages: list[ScrapedPage] = field(default_factory=list)
    not_read: list[dict[str, str]] = field(default_factory=list)
    stopped_because: str | None = None
    unvisited: int = 0
    duration_ms: int = 0

    @property
    def complete(self) -> bool:
        """False when a budget, a block or a temporary failure may have hidden data."""
        return self.stopped_because is None and not any(item["outcome"] in _INCOMPLETE for item in self.not_read)

    def summary(self) -> dict[str, object]:
        return {
            "pages_read": [page.final_url or page.url for page in self.pages],
            "not_read": self.not_read,
            "stopped_because": self.stopped_because,
            "unvisited_urls": self.unvisited,
            "duration_ms": self.duration_ms,
            "pages": len(self.pages),
            "status": "OK" if self.complete else ("PARTIAL" if self.pages else "NOT_CRAWLED"),
        }


def canonical_url(url: str) -> str:
    parsed = urlparse(url.strip())
    host = (parsed.hostname or "").lower().rstrip(".")
    if parsed.port not in (None, 80, 443):
        host = f"{host}:{parsed.port}"
    path = re.sub(r"/{2,}", "/", parsed.path or "/")
    if len(path) > 1:
        path = path.rstrip("/")
    query = urlencode(sorted((k, v) for k, v in parse_qsl(parsed.query, keep_blank_values=True) if not _TRACKING_PARAMS.match(k)))
    return urlunparse((parsed.scheme.lower(), host, path, "", query, ""))


def _dedupe_key(url: str) -> str:
    """http/https and www variants are the same page."""
    return canonical_url(url).split("://", 1)[-1].removeprefix("www.")


def _site(url: str) -> str:
    return (urlparse(url).hostname or "").lower().removeprefix("www.")


def classify(page: ScrapedPage) -> str:
    if page.scrape_method == "robots_blocked":
        return scraper.ROBOTS_DISALLOWED
    if page.outcome != scraper.OK:
        return page.outcome
    if page.status_code == 0:
        return scraper.NETWORK_ERROR
    if page.status_code >= 400:
        return {401: scraper.LOGIN_REQUIRED, 403: scraper.BLOCKED, 404: scraper.NOT_FOUND,
                429: scraper.RATE_LIMITED}.get(page.status_code, scraper.HTTP_ERROR)
    return scraper.OK


async def _fetch_with_retries(
    url: str,
    fetch: Callable[..., Awaitable[ScrapedPage]],
    limits: CrawlLimits,
    allow_render: bool,
    deadline: float,
    before_fetch: Callable[[], Awaitable[None]] | None,
) -> tuple[ScrapedPage | None, str]:
    for attempt in range(limits.max_retries + 1):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return None, "TIME_BUDGET"

        async def one_request() -> ScrapedPage:
            if before_fetch:
                await before_fetch()
            page = await fetch(url, use_playwright=allow_render)
            if not getattr(page, "observed_at", None):
                page.observed_at = datetime.now(timezone.utc).isoformat()
            return page

        try:
            page = await asyncio.wait_for(one_request(), timeout=remaining)
        except asyncio.TimeoutError:
            return None, "TIME_BUDGET"
        outcome = classify(page)
        retryable = outcome in (scraper.NETWORK_ERROR, scraper.HTTP_ERROR) and (
            page.status_code == 0 or page.status_code >= 500 or page.status_code == 408
        )
        wait = limits.backoff_sec * (2**attempt)
        # A 429 is retried only when the server says when, and soon.
        if outcome == scraper.RATE_LIMITED and page.retry_after_sec is not None:
            retryable, wait = page.retry_after_sec <= MAX_RETRY_WAIT_SEC, float(page.retry_after_sec)
        if not retryable or attempt == limits.max_retries or wait >= deadline - time.monotonic():
            return page, outcome
        await asyncio.sleep(wait)
    return None, "TIME_BUDGET"


async def crawl_site(
    start_url: str,
    *,
    fetch: Callable[..., Awaitable[ScrapedPage]] | None = None,
    limits: CrawlLimits | None = None,
    guess_paths: tuple[str, ...] = (),
    excluded_paths: tuple[str, ...] = (),
    before_fetch: Callable[[], Awaitable[None]] | None = None,
    official_paths: tuple[str, ...] = (),
    official_path_markers: tuple[str, ...] = (),
    strict_start_host: bool = False,
) -> CrawlResult:
    """Read a site breadth-first, most useful pages first. max_depth=0 follows pagination only."""
    fetch = fetch or scraper.scrape_url
    limits = limits or CrawlLimits.from_settings()
    started = time.monotonic()
    deadline = started + limits.max_seconds
    result = CrawlResult()

    def finish() -> CrawlResult:
        result.duration_ms = max(0, round((time.monotonic() - started) * 1000))
        summary = result.summary()
        logger.info(
            "website_crawl_completed",
            duration_ms=summary["duration_ms"],
            pages=summary["pages"],
            status=summary["status"],
            not_read=len(result.not_read),
            stopped_because=result.stopped_because,
        )
        return result

    start = canonical_url(start_url if "://" in start_url else f"https://{start_url}")
    start_site = _site(start)
    start_policy, start_policy_reason = crawl_policy.check_url(start)
    if start_policy is not crawl_policy.CrawlPolicy.ALLOWED_AUTOMATED:
        result.not_read.append(
            {"url": start, "outcome": "POLICY_BLOCKED", "reason": start_policy_reason or "not_allowed"}
        )
        result.stopped_because = "CRAWL_POLICY"
        return finish()
    queue: list[tuple[int, int, int, str]] = [(0, 0, 0, start)]
    seen = {_dedupe_key(start)}
    read: set[str] = set()
    site = _site(start)
    order = 0
    refusals = 0
    attempted = 0

    def enqueue(link: str, depth: int) -> None:
        nonlocal order
        if not link.startswith(("http://", "https://")):
            return
        url = canonical_url(link)
        key = _dedupe_key(url)
        path = urlparse(url).path
        excluded = excluded_path(url, excluded_paths)
        if _site(url) != site or key in seen or _ASSET.search(path) or _SKIP_PATH.search(path) or excluded:
            return
        if official_path_markers and not (
            excluded_path(url, official_path_markers) or path.casefold().endswith("/sitemap.xml")
        ):
            return
        policy, reason = crawl_policy.check_url(url)
        if policy is not crawl_policy.CrawlPolicy.ALLOWED_AUTOMATED:
            result.not_read.append({"url": url, "outcome": "POLICY_BLOCKED", "reason": reason or "not_allowed"})
            return
        seen.add(key)
        if _DOCUMENT.search(path):
            result.not_read.append({"url": url, "outcome": scraper.UNSUPPORTED_CONTENT})
            return
        rank = next((i for i, word in enumerate(_PRIORITY) if word in path.lower()), len(_PRIORITY))
        order += 1
        queue.append((depth, rank, order, url))

    while queue:
        if attempted >= limits.max_pages:
            result.stopped_because = "PAGE_BUDGET"
            break
        if time.monotonic() >= deadline:
            result.stopped_because = "TIME_BUDGET"
            break
        queue.sort()
        # The first page runs alone: it decides the site and what else to read.
        size = 1 if attempted == 0 else min(limits.concurrency, limits.max_pages - attempted)
        batch, queue = queue[:size], queue[size:]
        responses = await asyncio.gather(
            *(
                _fetch_with_retries(url, fetch, limits, attempted == 0, deadline, before_fetch)
                for *_, url in batch
            )
        )
        for (depth, _, _, url), (page, outcome) in zip(batch, responses):
            first = attempted == 0
            attempted += 1
            if page is None:
                result.stopped_because = "TIME_BUDGET"
                result.not_read.append({"url": url, "outcome": outcome})
                continue
            if outcome != scraper.OK:
                result.not_read.append({"url": url, "outcome": outcome,
                                        "circuit_status": getattr(page, "circuit_status", "CLOSED")})
                refusals += outcome in _REFUSING
                continue
            final = canonical_url(page.final_url or url)
            if first:
                if strict_start_host and _site(final) != start_site:
                    result.not_read.append({"url": url, "outcome": "OFFICIAL_HOST_REDIRECT"})
                    continue
                site = _site(final)  # follow a homepage redirect to the company's new domain
            elif _site(final) != site:
                result.not_read.append({"url": url, "outcome": "OFF_SITE_REDIRECT"})
                continue
            if _dedupe_key(final) in read:
                continue
            read.add(_dedupe_key(final))
            seen.add(_dedupe_key(final))
            result.pages.append(page)
            if first and official_paths:
                for path in official_paths:
                    enqueue(urljoin(final, path), depth + 1)
            if official_path_markers and urlparse(final).path.casefold().endswith("/sitemap.xml"):
                try:
                    sitemap = ElementTree.fromstring(page.raw_html or "")
                    locations = [node.text.strip() for node in sitemap.findall(".//{*}loc") if node.text and node.text.strip()]
                except ElementTree.ParseError:
                    locations = [html.unescape(value) for value in re.findall(r"<loc[^>]*>(.*?)</loc>", page.raw_html or "", re.I | re.S)]
                for location in locations:
                    enqueue(urljoin(final, location.strip()), depth + 1)
            for link in page.next_links:
                enqueue(link, depth)
            if depth < limits.max_depth:
                for link in page.links:
                    enqueue(link, depth + 1)
                if first and not any(_site(link) == site and _dedupe_key(link) not in read for link in page.links):
                    for path in guess_paths:
                        enqueue(urljoin(final, path), depth + 1)
        if refusals >= 2:
            result.stopped_because = "SITE_REFUSING"
            break
        if result.stopped_because:
            break
    result.unvisited = len(queue)
    return finish()
