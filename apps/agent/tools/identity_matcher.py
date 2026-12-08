from __future__ import annotations

from difflib import SequenceMatcher
import re
from urllib.parse import urlparse


# Legal-form words only. "Traders", "Industries" or "Pakistan" tell businesses apart.
CORPORATE_SUFFIXES = [
    r"\(\s*(?:smc[\s-]*)?(?:pvt|private)\.?\s*\)",
    r"\bsmc[\s-]*(?:pvt|private)\b\.?",
    r"\b(?:pvt|private)\b\.?",
    r"\blimited\b",
    r"\bltd\b\.?",
    r"\binc\b\.?",
    r"\bcorp\b\.?",
    r"\bcorporation\b",
    r"\bco\b\.?",
]

# Many unrelated businesses live under these hosts, so the host alone identifies nobody.
# A per-business subdomain (acme.wixsite.com) is a different host and still counts.
SHARED_HOSTS = frozenset(
    {
        "alibaba.com",
        "blogspot.com",
        "daraz.pk",
        "facebook.com",
        "fb.com",
        "instagram.com",
        "linkedin.com",
        "pk.linkedin.com",
        "sites.google.com",
        "wa.me",
        "wixsite.com",
        "wordpress.com",
        "youtube.com",
    }
)


def extract_domain(url_or_domain: str | None) -> str | None:
    """Extract normalized root/host domain from a URL or domain string."""
    if not url_or_domain:
        return None
    raw = url_or_domain.strip().lower()
    if not raw:
        return None
    if "@" in raw and "://" not in raw:
        raw = raw.split("@", 1)[1]
    if "://" not in raw:
        raw = f"https://{raw}"
    parsed = urlparse(raw)
    host = (parsed.netloc or parsed.path).split("/")[0].split(":")[0].strip().lower()
    if host.startswith("www."):
        host = host[4:]
    return host or None


def normalize_phone(phone: str | None) -> str | None:
    """Normalize Pakistani mobile/landline numbers into +92XXXXXXXXXX format."""
    if not phone:
        return None
    digits = re.sub(r"\D", "", phone)
    if not digits or len(digits) < 7:
        return None
    if digits.startswith("0092"):
        digits = digits[2:]
    elif digits.startswith("0") and len(digits) in (10, 11):
        digits = "92" + digits[1:]
    elif digits.startswith("3") and len(digits) == 10:
        digits = "92" + digits
    elif not digits.startswith("92"):
        return f"+{digits}"
    return f"+{digits}"


def normalize_name(name: str | None) -> str:
    """Strip Pakistani corporate suffixes and normalize whitespace/punctuation."""
    if not name:
        return ""
    cleaned = name.lower().strip()
    cleaned = re.sub(r"[&]", " and ", cleaned)
    for pattern in CORPORATE_SUFFIXES:
        cleaned = re.sub(pattern, " ", cleaned, flags=re.IGNORECASE)
    # \w is Unicode-aware, so Urdu and other non-Latin names survive.
    cleaned = re.sub(r"[^\w\s]|_", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def similarity_ratio(name_a: str | None, name_b: str | None) -> float:
    """Compute normalized name similarity ratio in [0.0, 1.0]."""
    a = normalize_name(name_a)
    b = normalize_name(name_b)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    return SequenceMatcher(None, a, b).ratio()


def identity_domain(url_or_domain: str | None) -> str | None:
    """The domain, only when it can identify a single business."""
    domain = extract_domain(url_or_domain)
    return None if domain in SHARED_HOSTS else domain


def names_compatible(name_a: str | None, name_b: str | None, domain: str | None = None) -> bool:
    """Could two records on one domain be the same business?

    True when they share a word (allowing "Pharma" for "Pharmaceuticals") or when
    either name matches the domain itself, which covers junk page titles.
    """
    words_a, words_b = normalize_name(name_a).split(), normalize_name(name_b).split()
    if not words_a or not words_b:
        return True
    for a in words_a:
        for b in words_b:
            if a == b or (min(len(a), len(b)) >= 4 and (a.startswith(b) or b.startswith(a))):
                return True
    label = re.sub(r"[^a-z0-9]", "", (domain or "").split(".")[0])
    if len(label) < 4:
        return False
    return any(
        len(joined) >= 4 and (joined in label or label in joined)
        for joined in ("".join(words_a), "".join(words_b))
    )


def normalize_social_url(url: str | None) -> str | None:
    if not url:
        return None
    raw = url.strip().lower().rstrip("/")
    if not raw:
        return None
    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    host = parsed.netloc.replace("www.", "")
    path = parsed.path.rstrip("/")
    if not host:
        return None
    return f"{host}{path}"


def build_pg_trgm_query(threshold: float = 0.75) -> tuple[str, float]:
    """Return parameterized PostgreSQL pg_trgm similarity query for Company."""
    sql = (
        'SELECT id, name, "normalizedName", domain, city, ntn, "mainPhone", '
        'similarity("normalizedName", %s) AS sim '
        'FROM "Company" '
        'WHERE "orgId" = %s::uuid AND similarity("normalizedName", %s) >= %s '
        'ORDER BY sim DESC LIMIT 5'
    )
    return sql, threshold
