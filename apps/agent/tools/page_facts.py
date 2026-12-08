"""Deterministic field extraction. Every value carries where and how it was seen.

Page content is untrusted data: it is only matched and quoted here, never interpreted
as instructions, and nothing is filled in when a page does not show it.
"""

from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup, Tag

EXPECTED_FIELDS = ("organization_name", "email", "phone", "address")
EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
PHONE_REGEX = re.compile(r"(?:\+92|0092|0)[\s-]?[23]\d{1,2}[\s-]?\d{7,8}")
_ORG_TYPES = ("organization", "business", "corporation", "store", "restaurant", "company")
_GENERIC_ANCHORS = {"website", "visit website", "visit", "link", "here", "read more", "view", "details", "more"}


def _passage(text: str, value: str, radius: int = 60) -> str:
    at = text.find(value)
    if at < 0:
        return value[:160]
    return text[max(0, at - radius) : at + len(value) + radius].strip()


def jsonld_nodes(soup: BeautifulSoup) -> list[dict[str, Any]]:
    nodes: list[dict[str, Any]] = []

    def walk(value: Any) -> None:
        if isinstance(value, list):
            for child in value:
                walk(child)
        elif isinstance(value, dict):
            nodes.append(value)
            for child in value.values():
                walk(child)

    for script in soup.find_all("script", attrs={"type": re.compile(r"ld\+json", re.I)}):
        try:
            walk(json.loads(script.string or script.get_text() or "{}"))
        except (TypeError, ValueError, RecursionError):
            continue
    return nodes


def _is_org(node: dict[str, Any]) -> bool:
    kinds = node.get("@type")
    kinds = kinds if isinstance(kinds, list) else [kinds]
    return any(marker in str(kind).lower() for kind in kinds for marker in _ORG_TYPES)


def format_address(address: Any) -> str:
    if isinstance(address, str):
        return address.strip()
    if not isinstance(address, dict):
        return ""
    keys = ("streetAddress", "addressLocality", "addressRegion", "postalCode", "addressCountry")
    return ", ".join(str(address[k]).strip() for k in keys if address.get(k) and str(address[k]).strip())


def extract_claims(
    url: str,
    visible: BeautifulSoup,
    nodes: list[dict[str, Any]],
    text: str,
    fetched_at: str,
) -> list[dict[str, str]]:
    claims: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()

    def add(field: str, value: Any, passage: str, method: str) -> None:
        value = str(value or "").strip()
        if not value or (field, value.lower()) in seen:
            return
        seen.add((field, value.lower()))
        claims.append(
            {
                "field": field,
                "value": value[:300],
                "source_url": url,
                "passage": " ".join(passage.split())[:200],
                "fetched_at": fetched_at,
                "method": method,
            }
        )

    for node in nodes:
        quoted = json.dumps(node, ensure_ascii=False)[:200]
        if _is_org(node):
            add("organization_name", node.get("name"), quoted, "json_ld")
            add("email", str(node.get("email") or "").removeprefix("mailto:"), quoted, "json_ld")
            add("phone", node.get("telephone"), quoted, "json_ld")
        add("address", format_address(node.get("address")), quoted, "json_ld")

    meta = visible.find("meta", attrs={"property": "og:site_name"})
    if meta:
        add("organization_name", meta.get("content"), f"og:site_name={meta.get('content', '')}", "meta_tag")

    for anchor in visible.find_all("a", href=True):
        href = str(anchor["href"]).strip()
        label = anchor.get_text(" ", strip=True) or href
        if href.lower().startswith("mailto:"):
            add("email", href[7:].split("?")[0], f"{label} ({href})", "mailto_link")
        elif href.lower().startswith("tel:"):
            add("phone", href[4:], f"{label} ({href})", "tel_link")
        elif "wa.me/" in href or "api.whatsapp.com" in href:
            add("whatsapp", href, f"{label} ({href})", "link")

    for tag in visible.find_all("address"):
        block = tag.get_text(" ", strip=True)
        add("address", block, block, "address_tag")

    for email in EMAIL_REGEX.findall(text):
        if not email.lower().endswith((".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg")):
            add("email", email, _passage(text, email), "visible_text")
    for match in PHONE_REGEX.finditer(text):
        phone = match.group(0).strip()
        add("phone", phone, _passage(text, phone), "visible_text")
    return claims


def missing_fields(claims: list[dict[str, str]]) -> list[str]:
    present = {claim["field"] for claim in claims}
    return [field for field in EXPECTED_FIELDS if field not in present]


def _site(url: str) -> str:
    return (urlparse(url).hostname or "").lower().removeprefix("www.")


def extract_list_candidates(
    url: str,
    visible: BeautifulSoup,
    nodes: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """Businesses a list page points to. The list page itself is never a company."""
    here = _site(url)
    found: dict[str, dict[str, str]] = {}

    def add(name: str, link: str, passage: str) -> None:
        absolute = urljoin(url, link)
        site = _site(absolute)
        name = " ".join(name.split())
        if not site or site == here or not absolute.startswith(("http://", "https://")):
            return
        if not (3 <= len(name) <= 90) or name.lower() in _GENERIC_ANCHORS or "http" in name.lower():
            return
        found.setdefault(site, {"name": name, "url": absolute, "passage": " ".join(passage.split())[:200]})

    for node in nodes:
        if _is_org(node) and node.get("name") and node.get("url"):
            add(str(node["name"]), str(node["url"]), json.dumps(node, ensure_ascii=False))

    for row in visible.find_all(["li", "tr", "article"]):
        heading = row.find(["h2", "h3", "h4", "strong", "td"])
        for anchor in row.find_all("a", href=True):
            name = anchor.get_text(" ", strip=True)
            if name.lower() in _GENERIC_ANCHORS and isinstance(heading, Tag):
                name = heading.get_text(" ", strip=True)
            add(name, str(anchor["href"]), row.get_text(" ", strip=True))

    # One or two outbound links are ordinary page links, not a business list.
    return list(found.values()) if len(found) >= 3 else []
