"""Conservative city/province extraction from an already-evidenced full address.

Only the shape ``..., <City>, <Province>[, PK|Pakistan]`` is accepted. Anything else returns
``(None, None)`` so unknown stays empty (AGENTS.md: never invent a fact).
"""
from __future__ import annotations

import re

_PROVINCES = {
    "punjab": "Punjab",
    "sindh": "Sindh",
    "khyber pakhtunkhwa": "Khyber Pakhtunkhwa",
    "kpk": "Khyber Pakhtunkhwa",
    "balochistan": "Balochistan",
    "gilgit-baltistan": "Gilgit-Baltistan",
    "gilgit baltistan": "Gilgit-Baltistan",
    "azad kashmir": "Azad Kashmir",
    "islamabad capital territory": "Islamabad Capital Territory",
}
_COUNTRY = {"pk", "pakistan"}
_CITY_RE = re.compile(r"^[A-Za-z][A-Za-z .'-]{1,40}$")


def parse_city_province(address: str | None) -> tuple[str | None, str | None]:
    """Return ``(city, province)`` parsed from the tail of ``address`` or ``(None, None)``."""
    if not address:
        return None, None
    parts = [p.strip() for p in str(address).split(",") if p.strip()]
    if parts and parts[-1].lower().rstrip(".") in _COUNTRY:
        parts = parts[:-1]
    if len(parts) < 2:
        return None, None
    province = _PROVINCES.get(parts[-1].lower())
    if not province:
        return None, None
    city = parts[-2]
    if not _CITY_RE.match(city) or len(city.split()) > 3:
        return None, province
    return city, province
