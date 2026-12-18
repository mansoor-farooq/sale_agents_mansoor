"""Deterministic city/province gate for discovery candidates.

A candidate is only rejected on *positive* evidence that it sits somewhere
else (its own city/province field, or a known city named in its address or
headquarters labels). Missing location data is reported as ``unknown`` so the
caller can mark it unconfirmed instead of inventing a location.
"""

from __future__ import annotations

import re
from typing import Any, Iterable

MATCH = "match"
MISMATCH = "mismatch"
UNKNOWN = "unknown"

# Used only to *detect* that a free-text address/label names another city.
_KNOWN_CITIES = (
    "karachi", "lahore", "islamabad", "rawalpindi", "faisalabad", "multan", "hyderabad",
    "peshawar", "quetta", "sialkot", "gujranwala", "bahawalpur", "sargodha", "sukkur",
    "larkana", "mardan", "abbottabad", "gujrat", "sheikhupura", "jhelum", "kasur",
    "rahim yar khan", "sahiwal", "okara", "mirpur", "muzaffarabad", "gilgit",
)
_PROVINCE_ALIASES = {
    "sindh": ("sindh",),
    "punjab": ("punjab",),
    "khyber pakhtunkhwa": ("khyber pakhtunkhwa", "kpk", "nwfp"),
    "balochistan": ("balochistan", "baluchistan"),
    "islamabad capital territory": ("islamabad capital territory", "ict", "islamabad"),
}


_URDU_CITY_NAMES = {
    "کراچی": "karachi", "لاہور": "lahore", "لاھور": "lahore", "اسلام آباد": "islamabad",
    "راولپنڈی": "rawalpindi", "فیصل آباد": "faisalabad", "ملتان": "multan",
    "حیدرآباد": "hyderabad", "حیدر آباد": "hyderabad", "پشاور": "peshawar", "کوئٹہ": "quetta",
    "سیالکوٹ": "sialkot", "گوجرانوالہ": "gujranwala", "سکھر": "sukkur",
}


def _norm(value: Any) -> str:
    text = re.sub(r"\s+", " ", str(value or "").casefold()).strip()
    for urdu, latin in _URDU_CITY_NAMES.items():
        text = text.replace(urdu, latin)
    return text


def _has_latin(text: str) -> bool:
    return bool(re.search(r"[a-z]", text))


def _terms(value: Any) -> list[str]:
    if isinstance(value, str):
        value = value.split(",")
    if not isinstance(value, Iterable):
        return []
    return [t for t in (_norm(v) for v in value) if t]


def _contains(text: str, term: str) -> bool:
    return bool(text and term and re.search(rf"(?<![a-z]){re.escape(term)}(?![a-z])", text))


def _province_key(value: str) -> str | None:
    for key, aliases in _PROVINCE_ALIASES.items():
        if any(_contains(value, alias) for alias in aliases):
            return key
    return None


def target_geography(params: dict[str, Any]) -> dict[str, list[str]]:
    cities = _terms(params.get("cities")) or _terms(params.get("city"))
    return {
        "cities": cities,
        "provinces": _terms(params.get("provinces")) or _terms(params.get("province")),
        "areas": _terms(params.get("areas")) or _terms(params.get("area")),
    }


def evaluate_geography(
    target: dict[str, list[str]],
    *,
    city: Any = None,
    area: Any = None,
    province: Any = None,
    address_texts: Iterable[Any] = (),
) -> tuple[str, str]:
    """Return (status, reason) for one candidate against the campaign target."""
    cities, provinces = target.get("cities") or [], target.get("provinces") or []
    if not cities and not provinces:
        return MATCH, "no geography constraint"

    own_city, own_area, own_province = _norm(city), _norm(area), _norm(province)
    texts = [t for t in (_norm(x) for x in address_texts) if t]
    place_texts = [t for t in (own_city, own_area, *texts) if t]

    if cities:
        if any(_contains(t, c) for t in place_texts for c in cities):
            return MATCH, "candidate location names a target city"
        # A city written only in a non-Latin script we cannot read is not evidence.
        if own_city and _has_latin(own_city):
            return MISMATCH, f"candidate city '{own_city}' is outside target {', '.join(cities)}"
        other = next(
            (k for t in place_texts for k in _KNOWN_CITIES if _contains(t, k) and k not in cities),
            None,
        )
        if other:
            return MISMATCH, f"candidate location names '{other}', outside target {', '.join(cities)}"

    if provinces:
        wanted = {_province_key(p) or p for p in provinces}
        seen = {_province_key(t) for t in (own_province, *texts) if t} - {None}
        if seen and not (seen & wanted):
            return MISMATCH, f"candidate province {sorted(seen)} is outside target {sorted(wanted)}"
        if seen & wanted and not cities:
            return MATCH, "candidate province matches target"

    return UNKNOWN, "candidate has no location evidence for the target geography"
