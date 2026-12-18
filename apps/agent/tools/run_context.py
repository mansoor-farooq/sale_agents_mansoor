"""What happened to outside calls during a run, and which tenant the run belongs to.

Sources record every provider call here. Without it a rate limit or outage is
indistinguishable from "there was nothing to find".
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from enum import Enum
from typing import Any, Iterator

import httpx


class ProviderStatus(str, Enum):
    OK = "OK"
    EMPTY = "EMPTY"
    RATE_LIMITED = "RATE_LIMITED"
    BLOCKED = "BLOCKED"
    ACCESS_DENIED = "ACCESS_DENIED"
    AUTH_FAILED = "AUTH_FAILED"
    ERROR = "ERROR"
    BUDGET_EXHAUSTED = "BUDGET_EXHAUSTED"
    NOT_CONFIGURED = "NOT_CONFIGURED"


ANSWERED = frozenset({ProviderStatus.OK, ProviderStatus.EMPTY})

_ledger: ContextVar[dict[str, Any] | None] = ContextVar("provider_ledger", default=None)
_org_id: ContextVar[str] = ContextVar("run_org_id", default="")


def status_from_exception(exc: Exception) -> ProviderStatus:
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        if code == 429:
            return ProviderStatus.RATE_LIMITED
        if code == 401:
            return ProviderStatus.AUTH_FAILED
        if code == 402:
            return ProviderStatus.BUDGET_EXHAUSTED
        if code == 403:
            return ProviderStatus.ACCESS_DENIED
    return ProviderStatus.ERROR


def describe_exception(exc: Exception) -> str:
    """Safe to log: some providers carry the API key in the URL, which httpx puts in the message."""
    if isinstance(exc, httpx.HTTPStatusError):
        return f"HTTP {exc.response.status_code}"
    return type(exc).__name__


def record_call(
    provider: str,
    capability: str,
    status: ProviderStatus,
    reason: str | None = None,
) -> None:
    ledger = _ledger.get()
    if ledger is None:
        return
    entry = ledger.setdefault(
        provider, {"capability": capability, "answered": 0, "failed": 0, "lastFailure": None}
    )
    if status in ANSWERED:
        entry["answered"] += 1
    else:
        entry["failed"] += 1
        entry["lastFailure"] = status.value
        if status is not ProviderStatus.BLOCKED:
            entry["lastReportableFailure"] = status.value
        if reason:
            entry["lastFailureReason"] = reason


def current_org_id() -> str:
    return _org_id.get()


def merge_ledgers(first: dict[str, Any], second: dict[str, Any]) -> dict[str, Any]:
    merged = {name: dict(entry) for name, entry in first.items()}
    for name, entry in second.items():
        if name not in merged:
            merged[name] = dict(entry)
            continue
        merged[name]["answered"] += entry["answered"]
        merged[name]["failed"] += entry["failed"]
        merged[name]["lastFailure"] = entry["lastFailure"] or merged[name]["lastFailure"]
        if entry.get("lastReportableFailure"):
            merged[name]["lastReportableFailure"] = entry["lastReportableFailure"]
        if entry.get("lastFailureReason"):
            merged[name]["lastFailureReason"] = entry["lastFailureReason"]
    return merged


@contextmanager
def run_scope(org_id: str | None = None) -> Iterator[dict[str, Any]]:
    ledger: dict[str, Any] = {}
    ledger_token = _ledger.set(ledger)
    org_token = _org_id.set(org_id or "")
    try:
        yield ledger
    finally:
        _ledger.reset(ledger_token)
        _org_id.reset(org_token)
