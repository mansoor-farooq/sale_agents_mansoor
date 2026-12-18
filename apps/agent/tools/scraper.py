from __future__ import annotations

import asyncio
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import hashlib
import re
import time
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

from bs4 import BeautifulSoup
import httpx
import structlog

from config import is_feature_enabled, settings
from tools import crawl_policy
from tools.cache_manager import CacheManager
from tools.page_facts import (
    EMAIL_REGEX,
    PHONE_REGEX,
    detect_platform,
    extract_claims,
    extract_list_candidates,
    format_address,
    jsonld_nodes,
)

logger = structlog.get_logger()

USER_AGENT = "INFA-Research-Bot/1.0 (+https://infotech.com.pk)"
PAUSE_HTTP_STATUSES = frozenset({401, 403, 429})
MAX_HTML_BYTES = 2_000_000
MAX_REDIRECTS = 5
MIN_USABLE_TEXT = 200

# Fetch outcomes. Only OK pages carry data.
OK = "OK"
ROBOTS_DISALLOWED = "ROBOTS_DISALLOWED"
MANUAL_ONLY = "MANUAL_OR_LICENSED_ONLY"
POLICY_BLOCKED = "POLICY_BLOCKED"
LOGIN_REQUIRED = "LOGIN_REQUIRED"
CAPTCHA = "CAPTCHA"
BLOCKED = "BLOCKED"
RATE_LIMITED = "RATE_LIMITED"
PAYWALL = "PAYWALL"
NOT_FOUND = "NOT_FOUND"
HTTP_ERROR = "HTTP_ERROR"
NETWORK_ERROR = "NETWORK_ERROR"
UNSUPPORTED_CONTENT = "UNSUPPORTED_CONTENT"

_CHALLENGE_PHRASES = ("verify you are human", "are you a robot", "just a moment", "attention required", "complete the captcha")
_NEXT_LABELS = {"next", "next page", "next \u00bb", "\u00bb", "\u203a", "older posts"}

# Website platform fingerprints. Matched only against what the page itself loads or
# declares (asset URLs, inline scripts, generator meta, root ids), never body text or links.
TECH_SIGNALS_MAP: dict[str, list[str]] = {
    "WordPress": ["/wp-content/", "/wp-includes/", "generator:wordpress"],
    "Shopify": ["cdn.shopify.com", "shopify.theme"],
    "WooCommerce": ["/plugins/woocommerce/", "wc-ajax", "generator:woocommerce"],
    "Magento": ["x-magento-init", "/static/frontend/magento/", "mage/cookies"],
    "React": ["/_next/static", "id:__next", "id:react-root"],
    "Google Analytics": ["googletagmanager.com", "gtag("],
}

# Business systems cannot be proven from a public page: a company may sell, write about
# or link to them. These are recorded as mentions, never as software the company uses.
SYSTEM_MENTION_MARKERS: dict[str, list[str]] = {
    "SAP": ["sap.com", "sap fiori", "sap s/4hana", "sap b1"],
    "Odoo": ["odoo", "/web/login"],
    "Tally ERP": ["tally erp", "tallyprime"],
    "Oracle": ["oracle erp", "netsuite"],
}

ECOMMERCE_PLATFORMS = ("Shopify", "WooCommerce", "Magento")


def _loaded_asset_text(soup: BeautifulSoup) -> str:
    """Collect only the parts of a page that show how it is built."""
    parts: list[str] = []
    for tag in soup.find_all(["script", "link", "img", "iframe", "source"]):
        parts.extend(str(tag.get(attr)) for attr in ("src", "href") if tag.get(attr))
        if tag.name == "script":
            script_type = str(tag.get("type") or "").lower()
            if "ld+json" not in script_type:
                parts.append(script_type)
                parts.append(tag.string or "")
    for meta in soup.find_all("meta", attrs={"name": re.compile(r"^generator$", re.I)}):
        parts.append(f"generator:{meta.get('content', '')}")
    for root_id in ("__next", "react-root"):
        if soup.find(id=root_id):
            parts.append(f"id:{root_id}")
    return "\n".join(parts).lower()


def _has_cart_control(soup: BeautifulSoup) -> bool:
    for tag in soup.find_all(["button", "input", "a"]):
        label = f"{tag.get_text(' ', strip=True)} {tag.get('value', '')}".lower()
        if "add to cart" in label:
            return True
    return False


@dataclass
class ScrapedPage:
    url: str
    final_url: str = ""
    status_code: int = 0
    title: str = ""
    text: str = ""
    raw_html: str = field(default="", repr=False, compare=False)
    links: list[str] = field(default_factory=list)
    emails: list[str] = field(default_factory=list)
    phones: list[str] = field(default_factory=list)
    addresses: list[str] = field(default_factory=list)
    whatsapp_links: list[str] = field(default_factory=list)
    social_links: dict[str, str] = field(default_factory=dict)
    tech_stack_signals: list[str] = field(default_factory=list)
    system_mentions: list[str] = field(default_factory=list)
    has_ecommerce: bool = False
    scrape_method: str = "httpx"
    error: str | None = None
    retry_after_sec: int | None = None
    policy_blocked: bool = False
    outcome: str = OK
    next_links: list[str] = field(default_factory=list)
    claims: list[dict[str, str]] = field(default_factory=list)
    list_candidates: list[dict[str, str]] = field(default_factory=list)
    clean_markdown: str = ""
    content_hash: str | None = None
    retrieved_at: str | None = None
    source_record_date: str | None = None
    freshness_status: str = "UNKNOWN"
    cache_status: str = "MISS"
    circuit_status: str = "CLOSED"
    source_ttl_days: int | None = None
    platform: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "url": self.url,
            "platform": self.platform,
            "final_url": self.final_url,
            "status_code": self.status_code,
            "title": self.title,
            "text": self.text,
            "links": self.links,
            "emails": self.emails,
            "phones": self.phones,
            "addresses": self.addresses,
            "whatsapp_links": self.whatsapp_links,
            "social_links": self.social_links,
            "tech_stack_signals": self.tech_stack_signals,
            "system_mentions": self.system_mentions,
            "has_ecommerce": self.has_ecommerce,
            "scrape_method": self.scrape_method,
            "error": self.error,
            "retry_after_sec": self.retry_after_sec,
            "policy_blocked": self.policy_blocked,
            "outcome": self.outcome,
            "next_links": self.next_links,
            "claims": self.claims,
            "list_candidates": self.list_candidates,
            "content_hash": self.content_hash,
            "retrieved_at": self.retrieved_at,
            "source_record_date": self.source_record_date,
            "freshness_status": self.freshness_status,
            "cache_status": self.cache_status,
            "circuit_status": self.circuit_status,
            "source_ttl_days": self.source_ttl_days,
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
        self._locks: dict[tuple[int, str], asyncio.Lock] = {}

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
                resp = await self._fetch_robots(robots_url)
                if resp is None:
                    rp = None
                else:
                    if resp.status_code == 200 and resp.text:
                        rp.parse(resp.text.splitlines())
                    elif resp.status_code in PAUSE_HTTP_STATUSES or resp.status_code >= 500:
                        rp.parse(["User-agent: *", "Disallow: /"])
                        if not hasattr(self, "_robots_status"):
                            self._robots_status = {}
                        self._robots_status[domain_key] = (
                            "ROBOTS_UNAVAILABLE_5XX" if resp.status_code >= 500 else "ROBOTS_RATE_LIMITED"
                        )
                    else:
                        rp = None
            except Exception:
                rp = None
            self._robots_cache[domain_key] = (now, rp)

        if rp is None:
            return True, self.base_delay_sec

        allowed = rp.can_fetch(USER_AGENT, url)
        if not hasattr(self, "_robots_status"):
            self._robots_status = {}
        if not allowed and domain_key not in self._robots_status:
            self._robots_status[domain_key] = "ROBOTS_DISALLOW"
        crawl_delay = rp.crawl_delay(USER_AGENT)
        delay = max(self.base_delay_sec, float(crawl_delay)) if crawl_delay else self.base_delay_sec
        return allowed, min(delay, 10.0)

    def get_robots_status(self, url: str) -> str:
        domain_key = f"{urlparse(url).scheme}://{urlparse(url).netloc}".lower()
        return getattr(self, "_robots_status", {}).get(domain_key, "OK")

    @staticmethod
    async def _fetch_robots(url: str) -> httpx.Response | None:
        """Follow redirects by hand so no hop reaches a blocked or internal address."""
        async with _http_client(4.0) as client:
            for _ in range(4):
                if crawl_policy.check_url(url)[0] is not crawl_policy.CrawlPolicy.ALLOWED_AUTOMATED:
                    return None
                if not await crawl_policy.resolves_publicly(crawl_policy.host_of(url)):
                    return None
                resp = await client.get(url, headers={"User-Agent": USER_AGENT})
                location = resp.headers.get("location")
                if resp.status_code not in (301, 302, 303, 307, 308) or not location:
                    return resp
                url = urljoin(url, location)
        return None

    async def wait_turn(self, domain: str, min_delay: float) -> None:
        key = domain.lower()
        lock = self._locks.setdefault((id(asyncio.get_running_loop()), key), asyncio.Lock())
        async with lock:
            delay = max(min_delay, self._adaptive_delay.get(key, self.base_delay_sec))
            last = self._last_fetch.get(key, 0.0)
            elapsed = time.monotonic() - last
            if last > 0 and elapsed < delay:
                await asyncio.sleep(min(delay - elapsed, 10.0))
            self._last_fetch[key] = time.monotonic()

    def record_latency(self, domain: str, latency_sec: float) -> None:
        key = domain.lower()
        target = max(self.base_delay_sec, min(latency_sec * 0.5, 5.0))
        prev = self._adaptive_delay.get(key, self.base_delay_sec)
        self._adaptive_delay[key] = round((prev + target) / 2.0, 3)


_DOMAIN_CONTROLLER = PoliteDomainController()


class PublicHttpCache:
    """Small URL-keyed cache for public response bodies; it carries no tenant data."""

    def __init__(self, max_bytes: int = 32 * 1024 * 1024) -> None:
        self.max_bytes = max(1, max_bytes)
        self._entries: OrderedDict[str, tuple[float, dict[str, Any], int]] = OrderedDict()
        self._stored_bytes = 0

    def get(self, namespace: str, key: str) -> dict[str, Any] | None:
        cache_key = f"{namespace}:{key}"
        entry = self._entries.get(cache_key)
        if entry is None:
            return None
        expires_at, value, _size = entry
        if time.monotonic() >= expires_at:
            return None
        self._entries.move_to_end(cache_key)
        return dict(value)

    def get_stale(self, namespace: str, key: str) -> dict[str, Any] | None:
        """Retain expired validators/body for conditional revalidation, never as a fresh hit."""
        cache_key = f"{namespace}:{key}"
        entry = self._entries.get(cache_key)
        if entry:
            self._entries.move_to_end(cache_key)
        return dict(entry[1]) if entry else None

    def set(self, namespace: str, key: str, value: dict[str, Any], ttl_seconds: int) -> None:
        cache_key = f"{namespace}:{key}"
        size = len(str(value.get("body") or "").encode("utf-8"))
        existing = self._entries.pop(cache_key, None)
        if existing:
            self._stored_bytes -= existing[2]
        while self._entries and self._stored_bytes + size > self.max_bytes:
            _old_key, (_expires_at, _old_value, old_size) = self._entries.popitem(last=False)
            self._stored_bytes -= old_size
        if size > self.max_bytes:
            return
        self._entries[cache_key] = (time.monotonic() + max(1, ttl_seconds), dict(value), size)
        self._stored_bytes += size

    def delete(self, namespace: str, key: str) -> None:
        entry = self._entries.pop(f"{namespace}:{key}", None)
        if entry:
            self._stored_bytes -= entry[2]


_HTTP_CACHE = PublicHttpCache()


class SourceCircuitBreaker:
    """Per-source circuit state with one half-open probe after cooldown."""

    def __init__(self, *, threshold: int = 5, cooldown_sec: float = 60.0,
                 clock=time.monotonic) -> None:
        self.threshold = max(1, threshold)
        self.cooldown_sec = max(0.0, cooldown_sec)
        self.clock = clock
        self._state: dict[str, dict[str, float | int | str]] = {}

    def before_request(self, source: str) -> tuple[bool, str]:
        key = source.casefold()
        state = self._state.get(key)
        if not state:
            return True, "CLOSED"
        if state["status"] == "OPEN":
            if self.clock() - float(state["opened_at"]) < self.cooldown_sec:
                return False, "OPEN"
            state["status"] = "HALF_OPEN"
            return True, "HALF_OPEN"
        if state["status"] == "HALF_OPEN":
            return False, "OPEN"
        return True, str(state["status"])

    def record(self, source: str, *, success: bool) -> str:
        key = source.casefold()
        state = self._state.setdefault(key, {"failures": 0, "status": "CLOSED", "opened_at": 0.0})
        if success:
            self._state.pop(key, None)
            return "CLOSED"
        if state["status"] == "HALF_OPEN":
            state["status"] = "OPEN"
            state["opened_at"] = self.clock()
            state["failures"] = self.threshold
            return "TRIPPED"
        state["failures"] = int(state["failures"]) + 1
        if int(state["failures"]) >= self.threshold:
            state["status"] = "OPEN"
            state["opened_at"] = self.clock()
            return "TRIPPED"
        return str(state["status"])


_SOURCE_CIRCUITS = SourceCircuitBreaker()


def _http_client(timeout: float, follow_redirects: bool = False) -> httpx.AsyncClient:
    # Public first-party pages must not inherit a dead machine-wide proxy. The
    # caller still enforces crawl policy, robots, rate limits, and host bounds;
    # this only makes the free HTTP transport direct and deterministic.
    return httpx.AsyncClient(timeout=timeout, follow_redirects=follow_redirects, trust_env=False)


def _drop_hidden(soup: BeautifulSoup) -> None:
    """Remove what a visitor cannot see, so hidden text is not stored as page facts."""
    hidden_style = re.compile(r"display\s*:\s*none|visibility\s*:\s*hidden", re.I)
    for tag in soup.find_all(attrs={"style": hidden_style}) + soup.find_all(attrs={"hidden": True}):
        if not tag.decomposed:
            tag.decompose()


def _clean_markdown_from_html(html: str) -> str:
    """Strip nav/footer/script/cookie boilerplate and emit compact Markdown for LLM efficiency."""
    clean_soup = BeautifulSoup(html or "", "html.parser")
    for tag in clean_soup(["script", "style", "noscript", "template", "nav", "footer", "aside", "svg"]):
        tag.decompose()
    _drop_hidden(clean_soup)
    lines: list[str] = []
    seen_lines: set[str] = set()
    for node in clean_soup.find_all(["h1", "h2", "h3", "p", "li"]):
        txt = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
        if len(txt) < 3 or txt in seen_lines:
            continue
        seen_lines.add(txt)
        if node.name == "h1":
            lines.append(f"# {txt}")
        elif node.name in ("h2", "h3"):
            lines.append(f"## {txt}")
        elif node.name == "li":
            lines.append(f"- {txt}")
        else:
            lines.append(txt)
    return "\n".join(lines)


def is_refusal_or_captcha(status_code: int, html: str = "") -> bool:
    """L4: Return True on HTTP 403/429 or anti-bot/CAPTCHA markers (never retry)."""
    if status_code in {403, 429}:
        return True
    low = (html or "").lower()
    return any(m in low for m in ("g-recaptcha", "hcaptcha", "cf-turnstile", "verify you are human"))


_L4_MAX_PAGES_PER_DOMAIN = 2
_L4_RENDERS: dict[str, int] = {}


def _l4_budget_left(url: str) -> bool:
    return _L4_RENDERS.get(urlparse(url).netloc.lower(), 0) < _L4_MAX_PAGES_PER_DOMAIN


def _l4_budget_use(url: str) -> None:
    host = urlparse(url).netloc.lower()
    _L4_RENDERS[host] = _L4_RENDERS.get(host, 0) + 1


def should_js_render(page: ScrapedPage) -> bool:
    """L4: Trigger JS render only when EXTRACT_L4_RENDER is ON and page is JS shell / empty / zero-contact."""
    if not is_feature_enabled("EXTRACT_L4_RENDER"):
        return False
    if is_refusal_or_captcha(page.status_code, page.raw_html):
        return False
    if len((page.text or "").strip()) < 200:
        return True
    url_l = (page.final_url or page.url or "").lower()
    if any(k in url_l for k in ("contact", "reach-us", "get-in-touch")) and not (page.emails or page.phones or page.whatsapp_links):
        return True
    return False


def parse_html_content(url: str, html: str, status_code: int = 200, method: str = "httpx") -> ScrapedPage:
    json_soup = BeautifulSoup(html or "", "html.parser")
    nodes = jsonld_nodes(json_soup)
    addresses: set[str] = {a for a in (format_address(node.get("address")) for node in nodes) if a}

    soup = BeautifulSoup(html or "", "html.parser")
    for tag in soup(["script", "style", "noscript", "template"]):
        tag.decompose()
    _drop_hidden(soup)

    title = (soup.title.string or "").strip() if soup.title and soup.title.string else ""
    text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True)).strip()

    links: list[str] = []
    whatsapp_links: list[str] = []
    social_links: dict[str, str] = {}
    fetched_at = datetime.now(timezone.utc).isoformat()
    claims = extract_claims(url, soup, nodes, text, fetched_at, raw_soup=json_soup)
    emails: set[str] = {c["value"] for c in claims if c["field"] == "email"}
    next_links: list[str] = [
        urljoin(url, str(tag["href"]))
        for tag in soup.find_all(["a", "link"], href=True)
        if "next" in (tag.get("rel") or [])
        or (tag.name == "a" and tag.get_text(" ", strip=True).lower() in _NEXT_LABELS)
    ]
    l5_enabled = is_feature_enabled("EXTRACT_L5_PATTERNS")
    if l5_enabled:
        from tools.page_facts import extract_pk_phones

        phones: set[str] = set(extract_pk_phones(text))
        phones.update(c["value"] for c in claims if c["field"] == "phone" and c.get("value"))
    else:
        phones = set(p.strip() for p in PHONE_REGEX.findall(text))
    for a in soup.find_all("a", href=True):
        href = str(a["href"]).strip()
        if href.startswith("mailto:"):
            continue
        if href.startswith("tel:"):
            phones.add(href.replace("tel:", "").strip())
            continue
        abs_url = urljoin(url, href)
        links.append(abs_url)
        lower_href = abs_url.lower()
        if "wa.me/" in lower_href or "api.whatsapp.com" in lower_href or (
            l5_enabled and ("web.whatsapp.com" in lower_href or lower_href.startswith("whatsapp://"))
        ):
            whatsapp_links.append(abs_url)
        elif "facebook.com/" in lower_href and "facebook" not in social_links:
            social_links["facebook"] = abs_url
        elif "instagram.com/" in lower_href and "instagram" not in social_links:
            social_links["instagram"] = abs_url
        elif "linkedin.com/" in lower_href and "linkedin" not in social_links:
            social_links["linkedin"] = abs_url
        elif "tiktok.com/" in lower_href and "tiktok" not in social_links:
            social_links["tiktok"] = abs_url

    assets = _loaded_asset_text(json_soup)
    tech_stack_signals: list[str] = [
        label for label, markers in TECH_SIGNALS_MAP.items() if any(m in assets for m in markers)
    ]
    if whatsapp_links or "wa.me/" in assets or "api.whatsapp.com" in assets:
        tech_stack_signals.append("WhatsApp Widget")

    lower_html = (html or "").lower()
    system_mentions = [
        label for label, markers in SYSTEM_MENTION_MARKERS.items() if any(m in lower_html for m in markers)
    ]

    has_ecommerce = any(p in tech_stack_signals for p in ECOMMERCE_PLATFORMS) or _has_cart_control(json_soup)
    clean_markdown = _clean_markdown_from_html(html or "")

    return ScrapedPage(
        url=url,
        final_url=url,
        status_code=status_code,
        title=title,
        text=text[:15000],
        raw_html=html or "",
        links=list(dict.fromkeys(links))[:500],
        emails=sorted(e for e in emails if not e.endswith(".png") and not e.endswith(".jpg")),
        phones=sorted(phones),
        addresses=sorted(addresses),
        whatsapp_links=list(dict.fromkeys(whatsapp_links)),
        social_links=social_links,
        tech_stack_signals=tech_stack_signals,
        system_mentions=system_mentions,
        has_ecommerce=has_ecommerce,
        scrape_method=method,
        next_links=list(dict.fromkeys(next_links)),
        claims=claims,
        list_candidates=extract_list_candidates(url, soup, nodes),
        clean_markdown=clean_markdown[:12000],
        platform=detect_platform(html or "") if is_feature_enabled("EXTRACT_L1_FINGERPRINT") else "",
    )


def _refusal(url: str, final_url: str, outcome: str, detail: str, status: int = 0,
             method: str = "httpx", retry_after: int | None = None) -> ScrapedPage:
    """A page that yields no data, only the reason why."""
    return ScrapedPage(
        url=url,
        final_url=final_url,
        status_code=status,
        scrape_method=method,
        error=detail,
        retry_after_sec=retry_after,
        policy_blocked=outcome not in (NOT_FOUND, HTTP_ERROR, NETWORK_ERROR, UNSUPPORTED_CONTENT),
        outcome=outcome,
    )


async def _gate(url: str, current: str, respect_robots: bool) -> tuple[ScrapedPage | None, float]:
    """Source policy, address safety and robots.txt, applied to every hop."""
    policy, reason = crawl_policy.check_url(current)
    if policy is crawl_policy.CrawlPolicy.MANUAL_OR_LICENSED_ONLY:
        return _refusal(url, current, MANUAL_ONLY, str(reason), method="policy"), 0.0
    if policy is crawl_policy.CrawlPolicy.BLOCKED:
        return _refusal(url, current, POLICY_BLOCKED, str(reason), method="policy"), 0.0
    if not await crawl_policy.resolves_publicly(crawl_policy.host_of(current)):
        return _refusal(url, current, NETWORK_ERROR, "Host does not resolve to a public address", method="failed"), 0.0
    delay = _DOMAIN_CONTROLLER.base_delay_sec
    if respect_robots:
        allowed, delay = await _DOMAIN_CONTROLLER.check_robots(current)
        if not allowed:
            logger.info("robots_txt_disallowed", url=current)
            return _refusal(url, current, ROBOTS_DISALLOWED, "Disallowed by robots.txt", 403, "robots_blocked"), 0.0
    return None, delay


def _inspect(url: str, final_url: str, status: int, html: str, method: str, retry_after: str | None) -> ScrapedPage:
    """Turn an HTTP answer into data, or into an honest reason for having none."""
    if status >= 400:
        outcome = {
            401: LOGIN_REQUIRED,
            402: PAYWALL,
            403: BLOCKED,
            404: NOT_FOUND,
            410: NOT_FOUND,
            429: RATE_LIMITED,
        }.get(status, HTTP_ERROR)
        return _refusal(url, final_url, outcome, f"HTTP {status}", status, method, parse_retry_after_seconds(retry_after))

    page = parse_html_content(final_url, html[:MAX_HTML_BYTES], status_code=status, method=method)
    short = len(page.text) < 1500
    head = f"{page.title} {page.text[:600]}".lower()
    if short and (any(p in head for p in _CHALLENGE_PHRASES) or "cf-challenge" in html.lower()):
        return _refusal(url, final_url, CAPTCHA, "Bot challenge page", status, method)
    login_path = re.search(r"/(log-?in|sign-?in|wp-login)", urlparse(final_url).path, re.I)
    if short and (login_path or re.search(r"""type=["']?password""", html, re.I)):
        return _refusal(url, final_url, LOGIN_REQUIRED, "Login page", status, method)
    page.url = url
    page.final_url = final_url
    return page


async def _fetch_http(url: str, timeout_sec: float, respect_robots: bool, excluded_paths: tuple[str, ...] = ()) -> ScrapedPage:
    current = url
    try:
        for _ in range(MAX_REDIRECTS + 1):
            if excluded_paths:
                from tools.crawler import excluded_path
                if excluded_path(current, excluded_paths):
                    return _refusal(url, current, POLICY_BLOCKED, "Excluded contact path")
            refused, delay = await _gate(url, current, respect_robots)
            if refused:
                return refused
            domain = urlparse(current).netloc
            can_fetch, circuit_state = _SOURCE_CIRCUITS.before_request(domain)
            if not can_fetch:
                page = _refusal(url, current, "CIRCUIT_OPEN", "Source circuit breaker is open")
                page.circuit_status = circuit_state
                return page
            cache_key = hashlib.sha256(current.encode("utf-8")).hexdigest()
            cached = (_HTTP_CACHE.get("website_http", cache_key)
                      or _HTTP_CACHE.get_stale("website_http", cache_key))
            if isinstance(cached, dict) and isinstance(cached.get("body"), str):
                actual_hash = hashlib.sha256(cached["body"].encode("utf-8")).hexdigest()
                if cached.get("content_hash") != actual_hash:
                    cached = None
            headers = {"User-Agent": USER_AGENT}
            if isinstance(cached, dict):
                if cached.get("etag"):
                    headers["If-None-Match"] = str(cached["etag"])
                if cached.get("last_modified"):
                    headers["If-Modified-Since"] = str(cached["last_modified"])
            async with _DOMAIN_CONTROLLER.semaphore_for(domain):
                await _DOMAIN_CONTROLLER.wait_turn(domain, delay)
                started = time.monotonic()
                async with _http_client(timeout_sec) as client:
                    resp = await client.get(current, headers=headers)
                _DOMAIN_CONTROLLER.record_latency(domain, time.monotonic() - started)
            retrieved_at = datetime.now(timezone.utc).isoformat()
            location = resp.headers.get("location")
            if resp.status_code in (301, 302, 303, 307, 308) and location:
                current = urljoin(current, location)
                continue
            if resp.status_code == 304:
                if not isinstance(cached, dict) or not isinstance(cached.get("body"), str):
                    page = _refusal(url, current, HTTP_ERROR, "304 response without cached representation", 304)
                    page.circuit_status = _SOURCE_CIRCUITS.record(domain, success=False)
                    return page
                body = cached["body"]
                digest = str(cached.get("content_hash") or hashlib.sha256(body.encode("utf-8")).hexdigest())
                cached["retrieved_at"] = retrieved_at
                cached["validated_at"] = retrieved_at
                _HTTP_CACHE.set("website_http", cache_key, cached,
                                CacheManager.get_source_ttl_seconds("official_website"))
                page = _inspect(url, current, 200, body, "httpx", None)
                page.content_hash = digest
                page.retrieved_at = retrieved_at
                page.source_record_date = cached.get("source_record_date")
                page.freshness_status = "FRESH"
                page.cache_status = "REVALIDATED_304"
                page.circuit_status = _SOURCE_CIRCUITS.record(domain, success=True)
                page.source_ttl_days = int(cached.get("source_ttl_days") or 21)
                return page
            content_type = resp.headers.get("content-type", "").lower()
            if resp.status_code < 400 and content_type and not any(k in content_type for k in ("html", "text/", "xml")):
                return _refusal(url, current, UNSUPPORTED_CONTENT, content_type[:80], resp.status_code)
            page = _inspect(url, current, resp.status_code, resp.text, "httpx", resp.headers.get("retry-after"))
            success = resp.status_code < 500 and resp.status_code != 429
            page.circuit_status = _SOURCE_CIRCUITS.record(domain, success=success)
            if success and resp.status_code < 400:
                body = resp.text[:MAX_HTML_BYTES]
                digest = hashlib.sha256(body.encode("utf-8")).hexdigest()
                _HTTP_CACHE.set("website_http", cache_key, {
                    "body": body,
                    "etag": resp.headers.get("etag"),
                    "last_modified": resp.headers.get("last-modified"),
                    "content_hash": digest,
                    "retrieved_at": retrieved_at,
                    "validated_at": retrieved_at,
                    "source_record_date": cached.get("source_record_date") if isinstance(cached, dict) else None,
                    "source_ttl_days": 21,
                }, CacheManager.get_source_ttl_seconds("official_website"))
                page.content_hash = digest
                page.retrieved_at = retrieved_at
                page.source_record_date = cached.get("source_record_date") if isinstance(cached, dict) else None
                page.freshness_status = "FRESH"
                page.cache_status = "STORED"
                page.source_ttl_days = 21
            return page
        return _refusal(url, current, HTTP_ERROR, "Too many redirects")
    except Exception as exc:
        logger.warning("scrape_url_failed", url=url, error=str(exc))
        page = _refusal(url, current, NETWORK_ERROR, str(exc), method="failed")
        page.circuit_status = _SOURCE_CIRCUITS.record(urlparse(current).netloc, success=False)
        return page


async def _fetch_rendered(url: str, timeout_ms: int, headless: bool) -> ScrapedPage | None:
    """Browser render for pages that need JavaScript. Returns None if unavailable."""
    try:
        from playwright.async_api import async_playwright

        async def guard(route: Any) -> None:
            if crawl_policy.check_url(route.request.url)[0] is crawl_policy.CrawlPolicy.ALLOWED_AUTOMATED:
                await route.continue_()
            else:
                await route.abort()

        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=headless)
            try:
                page = await browser.new_page(user_agent=USER_AGENT)
                await page.route("**/*", guard)
                response = await page.goto(url, timeout=timeout_ms, wait_until="networkidle")
                refused, _ = await _gate(url, page.url, respect_robots=True)
                if refused:
                    return refused
                return _inspect(
                    url,
                    page.url,
                    response.status if response else 200,
                    await page.content(),
                    "playwright",
                    response.headers.get("retry-after") if response else None,
                )
            finally:
                await browser.close()
    except Exception as exc:
        logger.warning("browser_render_unavailable", url=url, error=str(exc))
        return None


async def scrape_url(
    url: str,
    timeout_ms: int | None = None,
    headless: bool | None = None,
    use_playwright: bool = True,
    respect_robots: bool = True,
    excluded_paths: tuple[str, ...] = (),
) -> ScrapedPage:
    """Fetch one permitted public page: plain HTTP first, browser only as a fallback.

    The browser runs only when SCRAPER_BROWSER_FALLBACK is on, the caller allows it,
    and HTTP succeeded but returned no usable text. It never retries a refusal.
    """
    effective_timeout_ms = timeout_ms or settings.PLAYWRIGHT_TIMEOUT_MS
    if excluded_paths:
        page = await _fetch_http(url, max(5.0, effective_timeout_ms / 1000.0), respect_robots, excluded_paths)
    else:
        page = await _fetch_http(url, max(5.0, effective_timeout_ms / 1000.0), respect_robots)
    needs_render = page.outcome == OK and len(page.text) < MIN_USABLE_TEXT
    l4_render = (
        page.outcome == OK
        and should_js_render(page)
        and _l4_budget_left(page.final_url or url)
    )
    if (
        (needs_render and settings.SCRAPER_BROWSER_FALLBACK) or l4_render
    ) and use_playwright and not excluded_paths:
        if l4_render:
            _l4_budget_use(page.final_url or url)
        rendered = await _fetch_rendered(
            page.final_url or url,
            effective_timeout_ms,
            settings.PLAYWRIGHT_HEADLESS if headless is None else headless,
        )
        if rendered is not None:
            rendered.url = url
            return rendered
    return page
