"""Deterministic field extraction. Every value carries where and how it was seen.

Page content is untrusted data: it is only matched and quoted here, never interpreted
as instructions, and nothing is filled in when a page does not show it.
"""

from __future__ import annotations

import json
import html
import re
from typing import Any
from urllib.parse import unquote, urljoin, urlparse

from bs4 import BeautifulSoup, Tag
from config import is_feature_enabled
from tools.identity_matcher import normalize_phone

EXPECTED_FIELDS = ("organization_name", "email", "phone", "address")
EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
PHONE_REGEX = re.compile(r"(?:\+92|0092|0)[\s-]?[2345]\d{1,2}[\s-]?\d{7,8}")
_L5_PHONE_CANDIDATE_RE = re.compile(
    r"(?<!\d)(?:"
    r"(?:\+92|0092|92)[\s.\-]?\(?\d{2,3}\)?[\s.\-]?(?:\d{3}[\s.\-]?\d{3}[\s.\-]?\d{3}|\d{3,4}[\s.\-]?\d{3,4})(?:\s*/\s*\d{1,2})?"
    r"|03\d{2}[\s.\-]?\d{7}(?:\s*/\s*\d{1,2})?"
    r"|\(?0[2-9]\d{1,2}\)?[\s.\-]?\d{3,4}[\s.\-]?\d{3,4}(?:\s*/\s*\d{1,2})?"
    r"|(?:UAN[:\s\-]*)?(?:111[\s.\-]?\d{3}[\s.\-]?\d{3})"
    r")(?!\d)",
    re.I,
)
_CNIC_RE = re.compile(r"^\d{5}-\d{7}-\d$")
_OBFUSCATED_EMAIL_RE = re.compile(
    r"([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\))\s*([a-zA-Z0-9.-]+)\s*(?:\[dot\]|\(dot\))\s*([a-zA-Z]{2,})",
    re.I,
)
_WA_URL_PHONE_RE = re.compile(r"(?:wa\.me/|phone=)(\+?\d{10,15})", re.I)
_WA_TEXT_PHONE_RE = re.compile(
    r"(?:whatsapp|wa)\s*[:\-]?\s*((?:\+92|0092|92|0)?3\d{2}[\s.\-]?\d{7})",
    re.I,
)


_GENERIC_MAILBOX_PREFIXES = frozenset({
    "info", "sales", "contact", "hr", "admin", "support", "careers", "hello", "office",
})


def is_generic_mailbox(email: str) -> bool:
    """Return True if email local-part is a generic company mailbox (never attach to a person)."""
    local = (email or "").strip().lower().split("@", 1)[0]
    return local in _GENERIC_MAILBOX_PREFIXES


def detect_platform(html: str, headers: dict[str, str] | None = None) -> str:
    """L1: Deterministically fingerprint web platform from headers, meta generator, and asset markers."""
    low = (html or "").lower()
    hdrs = {str(k).lower(): str(v).lower() for k, v in (headers or {}).items()}
    if "cdn.shopify.com" in low or "shopify" in hdrs.get("x-shopify-stage", ""):
        return "SHOPIFY"
    if "woocommerce" in low or "/wp-content/plugins/woocommerce" in low:
        return "WOOCOMMERCE"
    if "/wp-content/" in low or "/wp-json" in low or 'name="generator" content="wordpress' in low:
        return "WORDPRESS"
    if "__next_data__" in low or "/_next/static/" in low:
        return "NEXT_SPA"
    if "__viewstate" in low or ".aspx" in low or "asp.net" in hdrs.get("x-powered-by", ""):
        return "ASPNET_IIS"
    if "wixstatic.com" in low or "wix.com" in hdrs.get("x-wix-request-id", ""):
        return "WIX"
    if "squarespace.com" in low or "static1.squarespace.com" in low:
        return "SQUARESPACE"
    if "/media/jui/" in low or 'name="generator" content="joomla' in low:
        return "JOOMLA"
    if "/sites/default/files/" in low or 'name="generator" content="drupal' in low:
        return "DRUPAL"
    if "<html" in low and "<body" in low:
        return "PLAIN_HTML"
    return "UNKNOWN"


_MICRODATA_FIELDS = {
    "telephone": "phone",
    "email": "email",
    "streetaddress": "address",
    "addresslocality": "city",
}
_MICRODATA_ORG_RE = re.compile(r"schema\.org/(?:organization|localbusiness|corporation|store|restaurant|foodestablishment)", re.I)


def extract_microdata(soup: BeautifulSoup) -> list[tuple[str, str, str]]:
    """L2: (field, value, verbatim_markup) from itemprop tags inside Organization/LocalBusiness itemscopes."""
    results: list[tuple[str, str, str]] = []
    for scope in soup.find_all(attrs={"itemscope": True, "itemtype": _MICRODATA_ORG_RE}):
        for tag in scope.find_all(attrs={"itemprop": True}):
            field = _MICRODATA_FIELDS.get(str(tag.get("itemprop") or "").strip().lower())
            if not field:
                continue
            href = str(tag.get("href") or "")
            if href.lower().startswith(("tel:", "mailto:")):
                value = href.split(":", 1)[1].split("?", 1)[0].strip()
            else:
                value = str(tag.get("content") or "").strip() or tag.get_text(" ", strip=True)
            if value:
                # BeautifulSoup re-serializes tags (attribute order changes), so the
                # excerpt is the value text itself, which is verbatim in the page.
                visible_text = tag.get_text(" ", strip=True)
                results.append((field, value, visible_text if visible_text and not href else value))
    return results


def decode_cfemail(hex_str: str) -> str | None:
    """Decode Cloudflare data-cfemail hex string."""
    cleaned = (hex_str or "").strip()
    if len(cleaned) < 4 or len(cleaned) % 2 != 0:
        return None
    try:
        key = int(cleaned[:2], 16)
        chars = [chr(int(cleaned[i : i + 2], 16) ^ key) for i in range(2, len(cleaned), 2)]
        email = "".join(chars).strip()
        return email if EMAIL_REGEX.fullmatch(email) else None
    except ValueError:
        return None


def extract_obfuscated_emails(text: str) -> list[tuple[str, str]]:
    """Return list of (decoded_email, verbatim_excerpt) from [at]/(dot) patterns."""
    results: list[tuple[str, str]] = []
    for match in _OBFUSCATED_EMAIL_RE.finditer(text or ""):
        decoded = f"{match.group(1)}@{match.group(2)}.{match.group(3)}".lower()
        if EMAIL_REGEX.fullmatch(decoded):
            results.append((decoded, match.group(0).strip()))
    return results


def extract_pk_phones(text: str) -> list[str]:
    """Extract Pakistan phone numbers (mobile, landline, UAN, slash-suffixes) while rejecting CNIC/dates/IDs."""
    found: list[str] = []
    for match in _L5_PHONE_CANDIDATE_RE.finditer(text or ""):
        raw = match.group(0).strip()
        if _CNIC_RE.match(raw):
            continue
        if "/" in raw:
            base, suffix = [part.strip() for part in raw.split("/", 1)]
            found.append(base)
            base_digits = re.sub(r"\D", "", base)
            if suffix.isdigit() and len(suffix) <= 2 and len(base_digits) >= len(suffix):
                found.append(base_digits[: -len(suffix)] + suffix)
        else:
            found.append(raw)
    return list(dict.fromkeys(found))


def extract_whatsapp_entries(soup: BeautifulSoup, text: str) -> list[tuple[str, str, str]]:
    """Return list of (e164_number, verbatim_excerpt, method) from links, widgets, and text."""
    entries: list[tuple[str, str, str]] = []
    seen: set[str] = set()

    def _add_wa(raw_digits: str, excerpt: str, method: str) -> None:
        norm = normalize_phone(raw_digits)
        if not norm or norm in seen:
            return
        seen.add(norm)
        entries.append((norm, excerpt[:240], method))

    for anchor in soup.find_all("a", href=True):
        href = str(anchor["href"]).strip()
        lower = href.lower()
        if any(m in lower for m in ("wa.me/", "api.whatsapp.com", "web.whatsapp.com", "whatsapp://")):
            m = _WA_URL_PHONE_RE.search(href)
            if m:
                _add_wa(m.group(1), href, "whatsapp_link")

    for el in soup.find_all(attrs={"data-whatsapp": True}):
        val = str(el.get("data-whatsapp") or "").strip()
        if val:
            _add_wa(val, val, "whatsapp_widget")

    for el in soup.find_all(attrs={"data-phone": True}):
        val = str(el.get("data-phone") or "").strip()
        if val and ("wa" in " ".join(el.get("class") or []).lower() or "whatsapp" in str(el).lower()):
            _add_wa(val, val, "whatsapp_widget")

    for m in _WA_TEXT_PHONE_RE.finditer(text or ""):
        _add_wa(m.group(1), m.group(0).strip(), "whatsapp_text")

    return entries
_EXCLUDED_COMPANY_DOMAINS = frozenset({
    "panjiva.com", "importgenius.com", "rocketreach.co", "cbinsights.com",
    "investing.com", "latitude.to", "milkiyat.com", "list.com.pk",
    "layboard.in", "tavily.com", "allpakistanjob.com",
})
_ORG_TYPES = ("organization", "business", "corporation", "store", "restaurant", "company", "establishment")
_OPERATING_SCHEMA_TYPES = frozenset({
    "corporation", "localbusiness", "store", "restaurant", "foodestablishment",
    "grocerystore", "wholesalestore",
})
_GENERIC_ANCHORS = {"website", "visit website", "visit", "link", "here", "read more", "view", "details", "more"}
_EXPLICIT_FMCG_INDUSTRIES = (
    "tea", "spices?", "beverages?", "food", "biscuits?", "confectionery",
    "consumer goods", "FMCG",
)
_EXPLICIT_FMCG_OPERATIONS = (
    "manufacturing", "distribution", "packaging", "exports", "production", "wholesale",
)
_RELATION_DISCONFIRMERS = re.compile(
    r"\b(?:customer|customers|client|clients|partner|partners|partnering|vendor|vendors|"
    r"buyer|buyers|serving|hiring|plan|plans|planned|future|not|never|no longer|used to)\b",
    re.I,
)


def is_disallowed_company_domain(domain_or_url: str | None) -> bool:
    host = urlparse(domain_or_url or "").netloc or (domain_or_url or "").split("/", 1)[0]
    host = host.split(":", 1)[0].lower().removeprefix("www.").rstrip(".")
    if not host:
        return False
    if "jobs" in host and host.endswith(".pk"):
        return True
    return any(host == blocked or host.endswith(f".{blocked}") for blocked in _EXCLUDED_COMPANY_DOMAINS)


def is_allowed_company_email(email: str | None) -> bool:
    value = (email or "").strip().lower()
    if "@" not in value:
        return False
    local, domain = value.rsplit("@", 1)
    if not local or not domain:
        return False
    if domain == "example.com" or value in {"hello@company.com", "ali@company.pk"}:
        return False
    if (domain.startswith("sentry") and domain.endswith(".io")) or domain.startswith("sentry2."):
        return False
    return True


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


def _jsonld_passage(visible: BeautifulSoup, property_name: str, value: Any) -> str:
    """Return a contiguous excerpt from the fetched JSON-LD script, never a re-serialized node."""
    token = json.dumps(value, ensure_ascii=False)
    property_token = json.dumps(property_name, ensure_ascii=False)
    for script in visible.find_all("script", attrs={"type": re.compile(r"ld\+json", re.I)}):
        source = script.string or script.get_text()
        value_at = source.find(token)
        if value_at < 0:
            continue
        property_at = source.rfind(property_token, 0, value_at)
        if property_at < 0:
            continue
        end = value_at + len(token)
        if end - property_at > 2000:
            continue
        return source[property_at:end]
    return ""


def extract_claims(
    url: str,
    visible: BeautifulSoup,
    nodes: list[dict[str, Any]],
    text: str,
    fetched_at: str,
    raw_soup: BeautifulSoup | None = None,
) -> list[dict[str, str]]:
    l5_enabled = is_feature_enabled("EXTRACT_L5_PATTERNS")
    jsonld_soup = (raw_soup or visible) if l5_enabled else visible
    claims: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()

    def add(field: str, value: Any, passage: str, method: str) -> None:
        value = str(value or "").strip()
        if field == "email" and not is_allowed_company_email(value):
            return
        if not value or (field, value.lower()) in seen:
            return
        seen.add((field, value.lower()))
        claims.append(
            {
                "field": field,
                "value": value[:300],
                "source_url": url,
                "passage": (passage[:2000] if method in {"json_ld", "meta_tag", "company_statement"} else " ".join(passage.split())[:200]),
                "fetched_at": fetched_at,
                "method": method,
            }
        )

    for node in nodes:
        if _is_org(node):
            add("organization_name", node.get("name"), _jsonld_passage(jsonld_soup, "name", node.get("name")), "json_ld")
            email = str(node.get("email") or "").removeprefix("mailto:")
            add("email", email, _jsonld_passage(jsonld_soup, "email", node.get("email")), "json_ld")
            add("phone", node.get("telephone"), _jsonld_passage(jsonld_soup, "telephone", node.get("telephone")), "json_ld")
            address = node.get("address")
            if isinstance(address, dict):
                locality = address.get("addressLocality")
                add("city", locality, _jsonld_passage(jsonld_soup, "addressLocality", locality), "json_ld")
                street = address.get("streetAddress")
                add("address", street, _jsonld_passage(jsonld_soup, "streetAddress", street), "json_ld")
            elif isinstance(address, str):
                add("address", address, _jsonld_passage(jsonld_soup, "address", address), "json_ld")
            for industry in node.get("industry", []) if isinstance(node.get("industry"), list) else [node.get("industry")]:
                add("industry", industry, _jsonld_passage(jsonld_soup, "industry", industry), "json_ld")
            for business_type in node.get("businessType", []) if isinstance(node.get("businessType"), list) else [node.get("businessType")]:
                add("business_type", business_type, _jsonld_passage(jsonld_soup, "businessType", business_type), "json_ld")
            employee_count = node.get("numberOfEmployees")
            if isinstance(employee_count, dict):
                count_container = employee_count
                employee_count = count_container.get("value")
            employee_passage = _jsonld_passage(jsonld_soup, "numberOfEmployees", employee_count)
            add("employees", employee_count, employee_passage, "json_ld")
            kinds = node.get("@type") if isinstance(node.get("@type"), list) else [node.get("@type")]
            for kind in kinds:
                if str(kind or "").casefold() in _OPERATING_SCHEMA_TYPES:
                    add("entity_type", kind, _jsonld_passage(jsonld_soup, "@type", kind), "json_ld")

    if is_feature_enabled("EXTRACT_L2_STRUCTURED"):
        for field, value, passage in extract_microdata(visible):
            add(field, value, passage, "microdata")

    meta = visible.find("meta", attrs={"property": "og:site_name"})
    if meta:
        add("organization_name", meta.get("content"), str(meta), "meta_tag")
    industry_meta = visible.find("meta", attrs={"name": re.compile(r"^industry$", re.I)})
    if industry_meta:
        add("industry", industry_meta.get("content"), str(industry_meta), "meta_tag")

    # Company-subject aliases are derived only from first-party organization
    # names already present in JSON-LD/meta. We never guess a company name from
    # a slug or an arbitrary capitalized phrase.
    company_aliases: set[str] = set()
    for node in nodes:
        if _is_org(node) and isinstance(node.get("name"), str):
            candidate = " ".join(node["name"].split())
            if candidate:
                company_aliases.add(candidate)
                words = candidate.split()
                if len(words) > 2:
                    company_aliases.add(" ".join(words[:2]))
                if len(words) >= 2 and len(words[0]) >= 4 and words[0].casefold() not in {
                    "the", "our", "your", "this", "national",
                }:
                    company_aliases.add(words[0])
    if meta and isinstance(meta.get("content"), str) and meta.get("content").strip():
        meta_name = " ".join(meta["content"].split())
        company_aliases.add(meta_name)
        meta_words = meta_name.split()
        if len(meta_words) >= 2 and len(meta_words[0]) >= 4 and meta_words[0].casefold() not in {
            "the", "our", "your", "this", "national",
        }:
            company_aliases.add(meta_words[0])
    title_text = " ".join(visible.title.get_text(" ", strip=True).split()) if visible.title else ""
    title_words = title_text.split()
    if title_words:
        title_alias = title_words[0]
        title_count = len(re.findall(r"(?<!\w)" + re.escape(title_alias) + r"(?!\w)", text, re.I))
        if len(title_alias) >= 4 and title_count >= 2 and title_alias.casefold() not in {
            "home", "about", "contact", "company", "national",
        }:
            company_aliases.add(title_alias)

    def company_subject_rest(sentence: str) -> str | None:
        stripped = sentence.strip()
        for alias in sorted(company_aliases, key=len, reverse=True):
            for match in re.finditer(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", stripped, re.I):
                rest = stripped[match.end():].lstrip(" \t,:-\u2013\u2014")
                # A product/brand heading is not itself a company predicate.
                if re.match(r"(?:brands?|products?|items?)\s+", rest, re.I):
                    continue
                if not re.match(
                    r"(?:is|are|was|were|has|have|produces?|manufactures?|distributes?|"
                    r"exports?|packages?|wholesales?|supplies?|operates?|speciali[sz]es?|"
                    r"ventured?|engaged?|redefines?)\b",
                    rest,
                    re.I,
                ):
                    continue
                if _RELATION_DISCONFIRMERS.search(stripped[:match.start()]):
                    continue
                return rest
        return None

    def has_safe_attribution(sentence: str) -> bool:
        if _RELATION_DISCONFIRMERS.search(sentence):
            return False
        return bool(re.match(r"\s*(?:we|our|our company|our business)\b", sentence, re.I)
                    or re.search(r"\b(?:at|from|as)\s+[^,]{1,80},\s*we\b", sentence, re.I)
                    or re.search(r"\bwe\s+(?:are|have|operate|manufacture|distribute|produce|export|package|supply|redefine|specialize|focus|build)\b", sentence, re.I)
                    or company_subject_rest(sentence) is not None)

    for anchor in visible.find_all("a", href=True):
        href = str(anchor["href"]).strip()
        label = anchor.get_text(" ", strip=True) or href
        if href.lower().startswith("mailto:"):
            excerpt = href if l5_enabled else f"{label} ({href})"
            add("email", href[7:].split("?")[0], excerpt, "mailto_link")
        elif href.lower().startswith("tel:"):
            excerpt = href if l5_enabled else f"{label} ({href})"
            add("phone", href[4:], excerpt, "tel_link")
        elif not l5_enabled and ("wa.me/" in href or "api.whatsapp.com" in href):
            add("whatsapp", href, f"{label} ({href})", "link")

    if l5_enabled:
        for wa_num, wa_excerpt, wa_method in extract_whatsapp_entries(visible, text):
            add("whatsapp", wa_num, wa_excerpt, wa_method)
        for cf_el in visible.find_all(attrs={"data-cfemail": True}):
            cf_hex = str(cf_el.get("data-cfemail") or "").strip()
            decoded = decode_cfemail(cf_hex)
            if decoded:
                add("email", decoded, cf_hex, "cfemail")
        for decoded_email, obf_excerpt in extract_obfuscated_emails(text):
            add("email", decoded_email, obf_excerpt, "obfuscated_email")

    for tag in visible.find_all("address"):
        block = tag.get_text(" ", strip=True)
        add("address", block, block, "address_tag")

    for email in EMAIL_REGEX.findall(text):
        if not email.lower().endswith((".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg")):
            add("email", email, _passage(text, email), "visible_text")
    if l5_enabled:
        for phone in extract_pk_phones(text):
            add("phone", phone, _passage(text, phone) or phone, "visible_text")
    else:
        for match in PHONE_REGEX.finditer(text):
            phone = match.group(0).strip()
            add("phone", phone, _passage(text, phone), "visible_text")

    operation_pattern = re.compile(
        r"\b(?:we|our company|our business)\s+(?:currently\s+)?"
        r"(?:operate|run|manage|maintain|manufacture|manufactures|distribute|distributes|produce|produces|export|exports|import|wholesale|wholesales|package|packages|retail|supply|supplies)\s+"
        r"(?:a|an|the|our)?\s*([\w&/-]+(?:\s+[\w&/-]+){0,3})",
        re.I,
    )
    for sentence in re.split(r"(?<=[.!?])\s+|[\r\n]+", text):
        if re.search(r"\b(?:not|never|no longer|used to|plan to|planned to|aim to|intend to)\b", sentence, re.I):
            continue
        for match in operation_pattern.finditer(sentence):
            operation = match.group(1).strip(" .,;:")
            if operation:
                add("operation", operation, _passage(text, match.group(0)), "first_party_statement")
        # A direct first-party/company-subject statement may use the exact
        # owner-confirmed operation noun (for example, "ventured into exports").
        # Store only the quoted term; do not map a verb to a different noun.
        if has_safe_attribution(sentence):
            for term in _EXPLICIT_FMCG_OPERATIONS:
                term_match = re.search(r"(?<!\w)" + term + r"(?!\w)", sentence, re.I)
                if not term_match:
                    continue
                term_context = sentence[max(0, term_match.start() - 140): term_match.end() + 80]
                nearby_first_party = re.search(r"\b(?:we|our|our company|our business)\b", term_context, re.I)
                nearby_operation = re.search(
                    r"\b(?:ventured?|engaged?|speciali[sz]e|focused|active|operations?|"
                    r"manufactur(?:e|es|ed|ing)|distribut(?:e|es|ed|ion)|packag(?:e|es|ed|ing)|"
                    r"export(?:s|ed|ing)?|produc(?:e|es|ed|tion)|wholesal(?:e|es|ed|ing))\b",
                    term_context, re.I,
                )
                company_subject_nearby = bool(
                    company_subject_rest(sentence)
                    and any(re.search(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", term_context, re.I)
                            for alias in company_aliases)
                )
                if (nearby_first_party or company_subject_nearby) and nearby_operation:
                    add("operation", term_match.group(0), sentence.strip(), "company_statement")
            rest = company_subject_rest(sentence)
            if rest is not None:
                direct_role = re.search(
                    r"\b(?:is|are)\s+(?:(?:an?|the)\s+)?"
                    r"(?:[a-z][\w/&-]*\s+){0,3}(manufacturer|distributor|exporter)\b",
                    rest, re.I,
                )
                if direct_role:
                    prefix = rest[:direct_role.start()]
                    if not _RELATION_DISCONFIRMERS.search(prefix):
                        role_value = direct_role.group(1)
                        add("business_type", role_value, sentence.strip(), "company_statement")
                        add("entity_type", role_value, sentence.strip(), "company_statement")
                direct_status = re.search(
                    r"\b(?:is|are)\s+(?:(?:an?|the)\s+)?"
                    r"(?:[a-z][\w/&-]*\s+){0,6}(company|organization|corporation|limited|ltd)\b",
                    rest, re.I,
                )
                if direct_status and not _RELATION_DISCONFIRMERS.search(rest[:direct_status.start()]):
                    status_value = direct_status.group(1)
                    add("entity_type", status_value.title(), sentence.strip(), "company_statement")
                direct_operation = re.search(
                    r"\b(?:manufactures?|distributes?|produces?|exports?|packages?|"
                    r"wholesales?|supplies?|operates?|speciali[sz]es?)\s+"
                    r"([^.!?]{1,180})",
                    rest, re.I,
                )
                if direct_operation:
                    operation = direct_operation.group(1).strip(" .,;:")
                    before_operation = rest[:direct_operation.start()]
                    # "ventured into exports" is handled as the exact noun
                    # above; do not treat that noun as an active verb and
                    # capture the unrelated following clause.
                    noun_after_preposition = bool(re.search(r"\b(?:into|of)\s*$", before_operation, re.I))
                    if operation and not noun_after_preposition and not _RELATION_DISCONFIRMERS.search(operation):
                        add("operation", operation, sentence.strip(), "company_statement")
            for term in _EXPLICIT_FMCG_INDUSTRIES:
                term_match = re.search(r"(?<!\w)" + term + r"(?!\w)", sentence, re.I)
                industry_context = re.search(
                    r"\b(?:industry|business|market leader|manufacturer|producer|distributor|"
                    r"exporter|manufactur(?:e|es|ed|ing)|distribut(?:e|es|ed|ion)|"
                    r"produc(?:e|es|ed|tion)|packag(?:e|es|ed|ing)|export(?:s|ed|ing)?|"
                    r"operate|operates|specialize|specializes|company|organization)\b",
                    sentence,
                    re.I,
                )
                if term_match and industry_context:
                    add("industry", term_match.group(0), sentence.strip(), "company_statement")
        if len(sentence) > 1000:
            continue
        location = re.compile(
            r"\b(head office|headquarters|registered office|regional office|branch|depot|warehouse|factory|located|address)\b"
            r"(?P<middle>.{0,180}?)\b(?P<city>Karachi|Lahore|Islamabad)\b",
            re.I | re.S,
        )
        for match in location.finditer(text):
            span = match.group(0)
            # Suite abbreviations such as "No." are valid address punctuation;
            # other sentence boundaries would make the city attribution unsafe.
            boundary_check = re.sub(r"\bNo\.", "No", span, flags=re.I)
            if re.search(r"[.!?](?:\s|$)", boundary_check):
                continue
            marker_at = span.casefold().find(match.group(1).casefold())
            previous_boundary = max(
                text.rfind(".", 0, match.start()),
                text.rfind("!", 0, match.start()),
                text.rfind("?", 0, match.start()),
            )
            attribution_prefix = text[previous_boundary + 1 : match.start()] + span[:marker_at]
            if _RELATION_DISCONFIRMERS.search(attribution_prefix):
                continue
            field = "operating_city" if match.group(1).casefold() in {"regional office", "branch", "depot", "warehouse", "factory", "located"} else "city"
            add(field, match.group("city"), span, "company_statement")
        address_block = re.compile(
            r"(?P<address>\b(?:sector|plot|street|road|avenue|block|house|building|"
            r"industrial\s+area|commercial\s+area)\b"
            r"[^.!?]{0,180}?\b(?P<city>Karachi|Lahore|Islamabad)\b"
            r"(?:\s*,?\s*(?:Pakistan|PK))?)",
            re.I | re.S,
        )
        for match in address_block.finditer(text):
            span = match.group("address")
            previous_boundary = max(
                text.rfind(".", 0, match.start()),
                text.rfind("!", 0, match.start()),
                text.rfind("?", 0, match.start()),
            )
            # Footer/navigation text can contain unrelated words such as
            # "partner" long before the address. Restrict disconfirmation to
            # the local clause immediately preceding the address marker while
            # still rejecting "our customer's address ..." constructions.
            attribution_prefix = text[max(previous_boundary + 1, match.start() - 96) : match.start()]
            if _RELATION_DISCONFIRMERS.search(attribution_prefix):
                continue
            field = (
                "operating_city"
                if re.search(r"\b(?:factory|warehouse|regional office|branch|depot)\b", attribution_prefix, re.I)
                else "city"
            )
            add(field, match.group("city"), span, "company_address")
        role = re.search(
            r"\b(?:we\s+are|(?:our company|our business|the company)\s+is)\s+"
            r"(?:an?\s+)?((?:[a-z]+\s+){0,3})(manufacturer|distributor|exporter)\b",
            sentence, re.I,
        )
        if role and not re.search(r"\b(?:customer|client|partner|vendor|buyer|serving|for|of|to|with)\b", role.group(1), re.I):
            add("business_type", role.group(2), sentence.strip(), "company_statement")
            add("entity_type", role.group(2), sentence.strip(), "company_statement")
            industry = re.match(r"\s+of\s+(FMCG|consumer goods|food\s*&\s*beverages?|beverages?|spices?|tea|biscuits?|confectionery)\b", sentence[role.end():], re.I)
            if industry:
                add("industry", industry.group(1), sentence.strip(), "company_statement")
        status = re.search(
            r"\b(?:we|our company|our business|the company)\s+(?:are|is)\s+"
            r"(?:an?\s+)?(?P<descriptor>[^.!?]{0,180}?)\bcompany\b",
            sentence,
            re.I,
        )
        if status and status.group("descriptor").strip() and not re.search(
            r"\b(?:customer|client|partner|partnering|vendor|buyer|serving|hiring|for|of|to|with)\b",
            status.group("descriptor"),
            re.I,
        ):
            add("entity_type", "Company", sentence.strip(), "company_statement")
        sector = re.search(
            r"\b(?:we|our company|our business|the company)\s+(?:operate|operates|specialize|specializes)\s+in\s+"
            r"(?:the\s+)?(FMCG|consumer goods|food\s*&\s*beverages?|beverages?|spices?|tea|biscuits?|confectionery)\b", sentence, re.I,
        )
        if sector:
            add("industry", sector.group(1), sentence.strip(), "company_statement")
    return claims


_PERSON_NAME_RE = re.compile(
    r"^(?:(?:Mr|Mrs|Ms|Miss|Dr|Prof|Engr)\.?\s+)?[A-Z][\w'’-]+(?:\s+[A-Z][\w'’-]+){1,3}$"
)
_NON_PERSON_NAME_RE = re.compile(
    r"\b(?:international\s+women(?:['’]s)?\s+day|world\s+environment\s+day|"
    r"international\s+day|world\s+day|event|conference|summit|festival|"
    r"award(?:s)?|celebration)\b",
    re.I,
)
_PERSON_TITLE_RE = re.compile(
    r"\b(?:Chief Executive Officer|Managing Director|Deputy Managing Director|"
    r"Chief Operating Officer|Chief Financial Officer|Chief Commercial Officer|"
    r"Chief Technology Officer|General Manager|Operations Manager|Production Manager|"
    r"Plant Manager|Factory Manager|Warehouse Manager|Distribution Manager|Sales Manager|"
    r"Commercial Manager|Marketing Manager|Procurement Manager|Supply Chain Manager|"
    r"Human Resources Manager|HR Manager|"
    r"Head of [A-Za-z &/-]{2,40}|CEO|COO|CFO|CTO|CMO|Chairman|Chairperson|President|"
    r"Director|Founder|Co-Founder|Owner|Partner|Manager)\b",
    re.I,
)
_INLINE_PERSON_TITLE_RE = re.compile(
    r"\b(?:Mr|Mrs|Ms|Miss|Dr|Prof|Engr)\.?\s+"
    r"(?P<name>[A-Z][\w'’-]+(?:\s+[A-Z][\w'’-]+){1,3})\s*,\s*"
    r"(?P<title>Chief Executive Officer|Managing Director|Deputy Managing Director|"
    r"Chief Operating Officer|Chief Financial Officer|Chief Commercial Officer|"
    r"Chief Technology Officer|General Manager|Operations Manager|Production Manager|"
    r"Plant Manager|Factory Manager|Warehouse Manager|Distribution Manager|Sales Manager|"
    r"Commercial Manager|Marketing Manager|Procurement Manager|Supply Chain Manager|"
    r"Human Resources Manager|HR Manager|"
    r"Head of [A-Za-z &/-]{2,40}|CEO|COO|CFO|CTO|CMO|Chairman|Chairperson|President|"
    r"Director|Founder|Co-Founder|Owner|Partner|Manager)\b"
)
_PERSON_BLOCK_TAGS = ("article", "li", "tr", "div", "section", "p")


def _is_person_name(value: str) -> bool:
    normalized = re.sub(r"\s+", " ", value.strip())
    return bool(_PERSON_NAME_RE.fullmatch(normalized)) and not _NON_PERSON_NAME_RE.search(normalized)


def email_belongs_to(full_name: str | None, email: str | None) -> bool:
    words = re.findall(r"[^\W\d_]+", (full_name or "").lower())
    if len(words) < 2 or "@" not in (email or ""):
        return False
    first, last = words[0], words[-1]
    mailbox = re.sub(r"[._\-]|\d+$", "", email.split("@", 1)[0].lower())
    return mailbox in {first + last, last + first, first[0] + last, first + last[0]}


def extract_contact_evidence(
    *,
    url: str,
    raw_html: str,
    text: str,
    observed_at: str | None,
) -> list[dict[str, str]]:
    """Extract public contact observations only when source excerpts are verbatim."""
    if not url or not observed_at:
        return []
    observations: list[dict[str, Any]] = []

    def add(field: str, value: str, excerpt: str, method: str, job_title: str | None = None) -> None:
        value = value.strip()
        if not value or not excerpt or (excerpt not in raw_html and excerpt not in text):
            return
        if field == "email" and not is_allowed_company_email(value):
            return
        item = {
            "field": field,
            "value": value,
            "source_url": url,
            "excerpt": excerpt,
            "observed_at": observed_at,
            "method": method,
        }
        if job_title:
            item["job_title"] = job_title
        observations.append(item)

    def attach_person_channels(full_name: str, block_excerpt: str, person_data: dict[str, Any] | None = None) -> None:
        """Attach channels only when they occur in the same grounded person block."""
        person = next(
            (
                item
                for item in reversed(observations)
                if item.get("field") == "person" and item.get("value") == full_name
            ),
            None,
        )
        if person is None:
            return
        if person_data is not None:
            email = person_data.get("email")
            phone = person_data.get("telephone")
            if (
                isinstance(email, str)
                and is_allowed_company_email(email.removeprefix("mailto:"))
                and not (is_feature_enabled("EXTRACT_L6_PEOPLE") and is_generic_mailbox(email.removeprefix("mailto:")))
            ):
                person["business_email"] = email.removeprefix("mailto:").strip()
            if isinstance(phone, str) and phone.strip():
                person["work_phone"] = phone.removeprefix("tel:").strip()
            return
        emails = list(dict.fromkeys(email for email in EMAIL_REGEX.findall(block_excerpt) if is_allowed_company_email(email)))
        if len(emails) == 1 and not is_generic_mailbox(emails[0]) and email_belongs_to(full_name, emails[0]):
            person["business_email"] = emails[0]
        phones = list(dict.fromkeys(match.group(0).strip() for match in PHONE_REGEX.finditer(block_excerpt)))
        if len(phones) == 1:
            person["work_phone"] = phones[0]

    visible_links = BeautifulSoup(raw_html or "", "html.parser")
    for tag in visible_links(["script", "style", "noscript", "template"]):
        tag.decompose()
    hidden_links = visible_links.find_all(attrs={"style": re.compile(r"display\s*:\s*none|visibility\s*:\s*hidden", re.I)})
    hidden_links += visible_links.find_all(attrs={"hidden": True})
    for tag in hidden_links:
        if not tag.decomposed:
            tag.decompose()

    def raw_href_excerpt(expected_href: str) -> str:
        pattern = re.compile(r"href\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s>]+))", re.I)
        for match in pattern.finditer(raw_html):
            raw_value = next((group for group in match.groups() if group is not None), "")
            if html.unescape(raw_value).strip() == expected_href:
                return match.group(0)
        return ""

    for anchor in visible_links.find_all("a", href=True):
        href = str(anchor.get("href") or "").strip()
        excerpt = raw_href_excerpt(href)
        if not excerpt:
            continue
        lowered = href.casefold()
        if lowered.startswith("mailto:"):
            email = unquote(href[7:].split("?", 1)[0]).strip()
            add("email", email, excerpt, "mailto_link")
        elif lowered.startswith("tel:"):
            phone = unquote(href[4:].split("?", 1)[0]).strip()
            add("phone", phone, excerpt, "tel_link")
    for match in EMAIL_REGEX.finditer(text):
        email = match.group(0)
        add("email", email, email, "visible_text")
    for match in PHONE_REGEX.finditer(text):
        phone = match.group(0).strip()
        add("phone", phone, phone, "visible_text")

    soup = BeautifulSoup(raw_html or "", "html.parser")
    for script in soup.find_all("script", attrs={"type": re.compile(r"ld\+json", re.I)}):
        source = script.string or script.get_text()
        if not source or source not in raw_html:
            continue
        try:
            root = json.loads(source)
        except (TypeError, ValueError, RecursionError):
            continue

        def visit(value: Any) -> None:
            if isinstance(value, list):
                for child in value:
                    visit(child)
                return
            if not isinstance(value, dict):
                return
            kinds = value.get("@type")
            kinds = kinds if isinstance(kinds, list) else [kinds]
            kind_names = {str(kind).casefold().rstrip("/").rsplit("/", 1)[-1] for kind in kinds if kind}
            name = value.get("name")
            title = value.get("jobTitle") or value.get("job_title")
            if "person" in kind_names and isinstance(name, str) and isinstance(title, str) and _is_person_name(name):
                add("person", name, source, "jsonld_person", title.strip())
                attach_person_channels(name, source, value)
                email = value.get("email")
                phone = value.get("telephone")
                if isinstance(email, str):
                    add("email", email.removeprefix("mailto:"), source, "jsonld_person")
                if isinstance(phone, str):
                    add("phone", phone.removeprefix("tel:"), source, "jsonld_person")
            if "contactpoint" in kind_names:
                email = value.get("email")
                phone = value.get("telephone")
                if isinstance(email, str):
                    add("email", email.removeprefix("mailto:"), source, "jsonld_contactpoint")
                if isinstance(phone, str):
                    add("phone", phone.removeprefix("tel:"), source, "jsonld_contactpoint")
            for child in value.values():
                if isinstance(child, (dict, list)):
                    visit(child)

        visit(root)

    # Only leaf-like card blocks can pair names and titles. A parent container
    # spanning several cards is skipped, so siblings never get cross-paired.
    visible = BeautifulSoup(raw_html or "", "html.parser")
    for tag in visible(["script", "style", "noscript", "template"]):
        tag.decompose()
    hidden_style = re.compile(r"display\s*:\s*none|visibility\s*:\s*hidden", re.I)
    hidden_tags = visible.find_all(attrs={"style": hidden_style}) + visible.find_all(attrs={"hidden": True})
    for tag in hidden_tags:
        if not tag.decomposed:
            tag.decompose()
    for block in visible.find_all(_PERSON_BLOCK_TAGS):
        has_child_block = bool(block.find(_PERSON_BLOCK_TAGS))
        if has_child_block and not block.find(["h1", "h2", "h3", "h4", "h5", "h6", "strong", "b"], recursive=False):
            continue
        block_text = re.sub(r"\s+", " ", block.get_text(" ", strip=True)).strip()
        if not block_text or (has_child_block and len(block_text) > 180) or block_text not in text:
            continue
        titles = list(dict.fromkeys(match.group(0).strip() for match in _PERSON_TITLE_RE.finditer(block_text)))
        inline_match = _INLINE_PERSON_TITLE_RE.search(block_text)
        if inline_match and not _RELATION_DISCONFIRMERS.search(block_text):
            inline_name = inline_match.group("name").strip()
            inline_title = inline_match.group("title").strip()
            if _is_person_name(inline_name):
                add("person", inline_name, block_text, "same_dom_block", inline_title)
                attach_person_channels(inline_name, block_text)
        if len(titles) != 1:
            continue
        headings = block.find_all(["h1", "h2", "h3", "h4", "h5", "h6", "strong", "b"], recursive=True)
        names = list(
            dict.fromkeys(
                re.sub(r"\s+", " ", heading.get_text(" ", strip=True)).strip()
                for heading in headings
                if _is_person_name(heading.get_text(" ", strip=True))
                and not re.search(r"\d", heading.get_text(" ", strip=True))
            )
        )
        if len(names) == 1:
            add("person", names[0], block_text, "same_dom_block", titles[0])
            attach_person_channels(names[0], block_text)
    return observations


def merge_contact_evidence(observations: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Deduplicate contacts and retain all distinct page excerpts and source URLs."""
    merged: dict[tuple[str, str, str], dict[str, Any]] = {}
    for observation in observations:
        field = observation.get("field", "")
        value = observation.get("value", "").strip()
        title = observation.get("job_title", "")
        if field == "email":
            normalized = value.casefold()
        elif field == "phone":
            normalized = normalize_phone(value) or re.sub(r"\D", "", value)
        else:
            normalized = re.sub(r"\D", "", value)
        if field == "person":
            normalized = " ".join(value.casefold().split())
        key = (field, normalized or value.casefold(), title.casefold())
        contact = merged.setdefault(
            key,
            {
                "field": field,
                "value": value,
                "source_url": observation["source_url"],
                "excerpt": observation["excerpt"],
                "observed_at": observation["observed_at"],
                "source_urls": [],
                "excerpts": [],
            },
        )
        if field == "person":
            contact["full_name"] = value
            contact["job_title"] = title
            if observation.get("business_email"):
                contact["business_email"] = observation["business_email"]
            if observation.get("work_phone"):
                contact["work_phone"] = observation["work_phone"]
        source_url = observation["source_url"]
        if source_url not in contact["source_urls"]:
            contact["source_urls"].append(source_url)
        excerpt = {
            "source_url": source_url,
            "excerpt": observation["excerpt"],
            "observed_at": observation["observed_at"],
            "method": observation.get("method", ""),
        }
        if excerpt not in contact["excerpts"]:
            contact["excerpts"].append(excerpt)
    return list(merged.values())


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
