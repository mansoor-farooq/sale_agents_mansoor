from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import re
import time
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

from bs4 import BeautifulSoup
import httpx
import structlog

from config import settings

logger = structlog.get_logger()

USER_AGENT = "INFA-Research-Bot/1.0 (+https://infotech.com.pk)"
PAUSE_HTTP_STATUSES = frozenset({401, 403, 429})

EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
PHONE_REGEX = re.compile(r"(?:\+92|0092|0)[\s-]?[23]\d{1,2}[\s-]?\d{7,8}")

TECH_SIGNALS_MAP: dict[str, list[str]] = {
    "WordPress": ["wp-content", "wp-includes", "wordpress"],
    "Shopify": ["cdn.shopify.com", "myshopify.com", "shopify"],
    "WooCommerce": ["woocommerce", "wc-ajax"],
    "Magento": ["mage/", "magento"],
    "React": ["__next", "react-root", "_next/static"],
    "SAP": ["sap.com", "sap fiori", "sap s/4hana", "sap b1"],
    "Odoo": ["odoo", "/web/login"],
    "Tally ERP": ["tally erp", "tallyprime"],
    "Oracle": ["oracle erp", "netsuite"],
    "WhatsApp Widget": ["wa.me/", "api.whatsapp.com", "whatsapp"],
    "Google Analytics": ["googletagmanager.com", "gtag("],
}


@dataclass
class ScrapedPage:
    url: str
    final_url: str = ""
    status_code: int = 0
    title: str = ""
    text: str = ""
    links: list[str] = field(default_factory=list)
    emails: list[str] = field(default_factory=list)
    phones: list[str] = field(default_factory=list)
    whatsapp_links: list[str] = field(default_factory=list)
    social_links: dict[str, str] = field(default_factory=dict)
    tech_stack_signals: list[str] = field(default_factory=list)
    has_ecommerce: bool = False
    scrape_method: str = "httpx"
    error: str | None = None
    retry_after_sec: int | None = None
    policy_blocked: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "url": self.url,
            "final_url": self.final_url,
            "status_code": self.status_code,
            "title": self.title,
            "text": self.text,
            "links": self.links,
            "emails": self.emails,
            "phones": self.phones,
            "whatsapp_links": self.whatsapp_links,
            "social_links": self.social_links,
            "tech_stack_signals": self.tech_stack_signals,
            "has_ecommerce": self.has_ecommerce,
            "scrape_method": self.scrape_method,
            "error": self.error,
            "retry_after_sec": self.retry_after_sec,
            "policy_blocked": self.policy_blocked,
        }


def parse_retry_after_seconds(value: str | None) -> int | None:
    if not value:
        return None
    raw = value.strip()
    if raw.isdigit():
        return max(1, min(int(raw), 86400))
    try:
        dt = parsedate_to_datetime(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta = int((dt - datetime.now(timezone.utc)).total_seconds())
        return max(1, min(delta, 86400))
    except Exception:
        return None


class PoliteDomainController:
    """Enforces robots.txt, per-domain concurrency caps, and latency-based AutoThrottle."""

    def __init__(self, max_per_domain: int = 2, base_delay_sec: float = 0.25) -> None:
        self.max_per_domain = max(1, max_per_domain)
        self.base_delay_sec = max(0.0, base_delay_sec)
        self._semaphores: dict[str, asyncio.Semaphore] = {}
        self._robots_cache: dict[str, tuple[float, RobotFileParser | None]] = {}
        self._last_fetch: dict[str, float] = {}
        self._adaptive_delay: dict[str, float] = {}

    def semaphore_for(self, domain: str) -> asyncio.Semaphore:
        key = domain.lower()
        if key not in self._semaphores:
            self._semaphores[key] = asyncio.Semaphore(self.max_per_domain)
        return self._semaphores[key]

    async def check_robots(self, url: str) -> tuple[bool, float]:
        parsed = urlparse(url)
        if not parsed.scheme or not parsed.netloc:
            return True, self.base_delay_sec
        domain_key = f"{parsed.scheme}://{parsed.netloc}".lower()
        now = time.monotonic()
        cached = self._robots_cache.get(domain_key)
        rp: RobotFileParser | None = None
        if cached and (now - cached[0]) < 3600:
            rp = cached[1]
        else:
            robots_url = f"{domain_key}/robots.txt"
            rp = RobotFileParser()
            try:
                async with httpx.AsyncClient(timeout=4.0, follow_redirects=True) as client:
                    resp = await client.get(robots_url, headers={"User-Agent": USER_AGENT})
                    if resp.status_code == 200 and resp.text:
                        rp.parse(resp.text.splitlines())
                    else:
                        rp = None
            except Exception:
                rp = None
            self._robots_cache[domain_key] = (now, rp)

        if rp is None:
            return True, self.base_delay_sec

        allowed = rp.can_fetch(USER_AGENT, url)
        crawl_delay = rp.crawl_delay(USER_AGENT)
        delay = max(self.base_delay_sec, float(crawl_delay)) if crawl_delay else self.base_delay_sec
        return allowed, min(delay, 10.0)

    async def wait_turn(self, domain: str, min_delay: float) -> None:
        key = domain.lower()
        delay = max(min_delay, self._adaptive_delay.get(key, self.base_delay_sec))
        last = self._last_fetch.get(key, 0.0)
        elapsed = time.monotonic() - last
        if last > 0 and elapsed < delay:
            await asyncio.sleep(min(delay - elapsed, 5.0))
        self._last_fetch[key] = time.monotonic()

    def record_latency(self, domain: str, latency_sec: float) -> None:
        key = domain.lower()
        target = max(self.base_delay_sec, min(latency_sec * 0.5, 5.0))
        prev = self._adaptive_delay.get(key, self.base_delay_sec)
        self._adaptive_delay[key] = round((prev + target) / 2.0, 3)


_DOMAIN_CONTROLLER = PoliteDomainController()


def parse_html_content(url: str, html: str, status_code: int = 200, method: str = "httpx") -> ScrapedPage:
    soup = BeautifulSoup(html or "", "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()

    title = (soup.title.string or "").strip() if soup.title and soup.title.string else ""
    text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True)).strip()

    links: list[str] = []
    whatsapp_links: list[str] = []
    social_links: dict[str, str] = {}
    emails: set[str] = set(EMAIL_REGEX.findall(html or ""))
    phones: set[str] = set(p.strip() for p in PHONE_REGEX.findall(text))

    for a in soup.find_all("a", href=True):
        href = str(a["href"]).strip()
        if href.startswith("mailto:"):
            emails.add(href.replace("mailto:", "").split("?")[0].strip())
            continue
        if href.startswith("tel:"):
            phones.add(href.replace("tel:", "").strip())
            continue
        abs_url = urljoin(url, href)
        links.append(abs_url)
        lower_href = abs_url.lower()
        if "wa.me/" in lower_href or "api.whatsapp.com" in lower_href:
            whatsapp_links.append(abs_url)
        elif "facebook.com/" in lower_href and "facebook" not in social_links:
            social_links["facebook"] = abs_url
        elif "instagram.com/" in lower_href and "instagram" not in social_links:
            social_links["instagram"] = abs_url
        elif "linkedin.com/" in lower_href and "linkedin" not in social_links:
            social_links["linkedin"] = abs_url

    lower_html = (html or "").lower()
    tech_stack_signals: list[str] = []
    for label, markers in TECH_SIGNALS_MAP.items():
        if any(m in lower_html for m in markers):
            tech_stack_signals.append(label)

    has_ecommerce = any(
        k in lower_html
        for k in ["add to cart", "checkout", "woocommerce", "shopify", "myshopify", "shopping cart"]
    )

    return ScrapedPage(
        url=url,
        final_url=url,
        status_code=status_code,
        title=title,
        text=text[:15000],
        links=list(dict.fromkeys(links))[:100],
        emails=sorted(e for e in emails if not e.endswith(".png") and not e.endswith(".jpg")),
        phones=sorted(phones),
        whatsapp_links=list(dict.fromkeys(whatsapp_links)),
        social_links=social_links,
        tech_stack_signals=tech_stack_signals,
        has_ecommerce=has_ecommerce,
        scrape_method=method,
    )


async def scrape_url(
    url: str,
    timeout_ms: int | None = None,
    headless: bool | None = None,
    use_playwright: bool = True,
    respect_robots: bool = True,
) -> ScrapedPage:
    """Politely fetch a permitted public URL respecting robots.txt, domain concurrency, and 401/403/429 backoff."""
    effective_timeout_ms = timeout_ms or settings.PLAYWRIGHT_TIMEOUT_MS
    effective_headless = settings.PLAYWRIGHT_HEADLESS if headless is None else headless
    timeout_sec = max(5.0, effective_timeout_ms / 1000.0)
    domain = urlparse(url).netloc or url

    min_delay = _DOMAIN_CONTROLLER.base_delay_sec
    if respect_robots:
        allowed, min_delay = await _DOMAIN_CONTROLLER.check_robots(url)
        if not allowed:
            logger.info("robots_txt_disallowed", url=url, domain=domain)
            return ScrapedPage(
                url=url,
                final_url=url,
                status_code=403,
                scrape_method="robots_blocked",
                error="Disallowed by robots.txt",
                policy_blocked=True,
            )

    sem = _DOMAIN_CONTROLLER.semaphore_for(domain)
    async with sem:
        await _DOMAIN_CONTROLLER.wait_turn(domain, min_delay)
        started = time.monotonic()

        if use_playwright:
            try:
                from playwright.async_api import async_playwright

                async with async_playwright() as p:
                    browser = await p.chromium.launch(headless=effective_headless)
                    try:
                        page = await browser.new_page(user_agent=USER_AGENT)
                        response = await page.goto(
                            url,
                            timeout=effective_timeout_ms,
                            wait_until="domcontentloaded",
                        )
                        status = response.status if response else 200
                        _DOMAIN_CONTROLLER.record_latency(domain, time.monotonic() - started)
                        if status in PAUSE_HTTP_STATUSES:
                            retry_after = parse_retry_after_seconds(
                                response.headers.get("retry-after") if response else None
                            )
                            return ScrapedPage(
                                url=url,
                                final_url=page.url or url,
                                status_code=status,
                                scrape_method="playwright",
                                error=f"Access restricted or rate-limited (HTTP {status})",
                                retry_after_sec=retry_after,
                                policy_blocked=True,
                            )
                        html = await page.content()
                        parsed = parse_html_content(url, html, status_code=status, method="playwright")
                        parsed.final_url = page.url or url
                        return parsed
                    finally:
                        await browser.close()
            except Exception as exc:
                logger.debug("playwright_fallback_to_httpx", url=url, error=str(exc))

        try:
            headers = {"User-Agent": USER_AGENT}
            async with httpx.AsyncClient(timeout=timeout_sec, follow_redirects=True) as client:
                resp = await client.get(url, headers=headers)
                _DOMAIN_CONTROLLER.record_latency(domain, time.monotonic() - started)
                if resp.status_code in PAUSE_HTTP_STATUSES:
                    retry_after = parse_retry_after_seconds(resp.headers.get("retry-after"))
                    return ScrapedPage(
                        url=url,
                        final_url=str(resp.url),
                        status_code=resp.status_code,
                        scrape_method="httpx",
                        error=f"Access restricted or rate-limited (HTTP {resp.status_code})",
                        retry_after_sec=retry_after,
                        policy_blocked=True,
                    )
                parsed = parse_html_content(url, resp.text, status_code=resp.status_code, method="httpx")
                parsed.final_url = str(resp.url)
                return parsed
        except Exception as exc:
            logger.warning("scrape_url_failed", url=url, error=str(exc))
            return ScrapedPage(url=url, final_url=url, status_code=0, scrape_method="failed", error=str(exc))
