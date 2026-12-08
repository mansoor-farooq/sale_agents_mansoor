"""How a finished campaign run is described to the sales team."""

from __future__ import annotations

from enum import Enum
from typing import Any


class RunOutcome(str, Enum):
    COMPLETE = "COMPLETE"
    PARTIAL = "PARTIAL"
    NO_VERIFIED_RESULTS = "NO_VERIFIED_RESULTS"
    FAILED = "FAILED"


def lost_capabilities(providers: dict[str, Any]) -> set[str]:
    """Capabilities ("search", "contacts", ...) for which no provider answered at all."""
    capabilities = {entry["capability"] for entry in providers.values()}
    answered = {entry["capability"] for entry in providers.values() if entry["answered"]}
    return capabilities - answered


def decide_run_outcome(
    *,
    providers: dict[str, Any],
    saved_leads: int,
    save_failures: int,
) -> RunOutcome:
    """Pick the one word shown for the run. FAILED also marks the campaign FAILED.

    providers: {name: {"capability", "answered", "failed", "lastFailure"}}
    """
    failed_calls = any(entry["failed"] for entry in providers.values())

    if save_failures and not saved_leads:
        return RunOutcome.FAILED

    # A configured search provider that was called and failed with nothing saved.
    search_failed_configured = any(
        entry["capability"] == "search"
        and entry["failed"]
        and entry.get("lastFailure") != "NOT_CONFIGURED"
        for entry in providers.values()
    )
    if search_failed_configured and "search" in lost_capabilities(providers) and not saved_leads:
        return RunOutcome.FAILED

    if failed_calls or save_failures:
        return RunOutcome.PARTIAL

    return RunOutcome.COMPLETE if saved_leads else RunOutcome.NO_VERIFIED_RESULTS
