"""Which URLs automated collection may touch. Checked before every request and redirect.

The code-level lists can only be tightened by configuration, never loosened. Data from a
manual_or_licensed_only source enters through a researcher or a licensed file import.
"""

from __future__ import annotations

import asyncio
from enum import Enum
import ipaddress
import socket
from urllib.parse import urlparse

from config import settings
from tools.lead_quality import NON_COMPANY_DOMAINS


class CrawlPolicy(str, Enum):
    ALLOWED_AUTOMATED = "allowed_automated"
    MANUAL_OR_LICENSED_ONLY = "manual_or_licensed_only"
    BLOCKED = "blocked"


# Terms read and found to forbid automated access, or platforms that restrict it.
TERMS_RESTRICTED_DOMAINS = frozenset(
    {
        "businesslist.pk",
        "linkedin.com",
        "facebook.com",
        "fb.com",
        "instagram.com",
        "twitter.com",
        "x.com",
    }
)

# Third-party directories and portals whose terms nobody has reviewed yet.
UNREVIEWED_DIRECTORY_DOMAINS = NON_COMPANY_DOMAINS | frozenset(
    {
        "clutch.co",
        "dnb.com",
        "glassdoor.com",
        "goodfirms.co",
        "indeed.com",
        "kompass.com",
        "mustakbil.com",
        "rozee.pk",
        "yellowpages.pk",
        "zoominfo.com",
    }
)


def _configured(raw: str) -> set[str]:
    return {item.strip().lower().lstrip(".") for item in (raw or "").split(",") if item.strip()}


def _matches(host: str, domains: set[str] | frozenset[str]) -> bool:
    return any(host == d or host.endswith(f".{d}") for d in domains)


def host_of(url: str) -> str:
    return (urlparse(url).hostname or "").lower().rstrip(".")


def check_url(url: str) -> tuple[CrawlPolicy, str | None]:
    try:
        parsed = urlparse(url)
        host = host_of(url)
        port = parsed.port
    except ValueError:
        return CrawlPolicy.BLOCKED, "malformed_url"
    if parsed.scheme not in ("http", "https") or not host:
        return CrawlPolicy.BLOCKED, "not_a_web_url"
    if parsed.username or parsed.password:
        return CrawlPolicy.BLOCKED, "credentials_in_url"
    if port not in (None, 80, 443):
        return CrawlPolicy.BLOCKED, "non_web_port"
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
        return CrawlPolicy.BLOCKED, "internal_host"
    try:
        if not ipaddress.ip_address(host).is_global:
            return CrawlPolicy.BLOCKED, "internal_address"
    except ValueError:
        if "." not in host:
            return CrawlPolicy.BLOCKED, "internal_host"
    if _matches(host, _configured(settings.SCRAPER_BLOCKED_DOMAINS)):
        return CrawlPolicy.BLOCKED, "blocked_by_config"
    if _matches(host, TERMS_RESTRICTED_DOMAINS):
        return CrawlPolicy.MANUAL_OR_LICENSED_ONLY, "terms_restrict_automation"
    if _matches(host, UNREVIEWED_DIRECTORY_DOMAINS):
        return CrawlPolicy.MANUAL_OR_LICENSED_ONLY, "directory_terms_not_reviewed"
    if _matches(host, _configured(settings.SCRAPER_MANUAL_ONLY_DOMAINS)):
        return CrawlPolicy.MANUAL_OR_LICENSED_ONLY, "manual_only_by_config"
    return CrawlPolicy.ALLOWED_AUTOMATED, None


async def resolves_publicly(host: str) -> bool:
    """False if the name does not resolve or points at a private or local address."""
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
        return bool(infos) and all(ipaddress.ip_address(info[4][0].split("%")[0]).is_global for info in infos)
    except (OSError, ValueError):
        return False
