"""Provider policy enforced immediately at each external-call boundary."""

from __future__ import annotations

from config import settings
from tools.run_context import ProviderStatus, record_call

FREE_ONLY_LOCKDOWN = True

KNOWN_PROVIDER_NAMES = frozenset(
    {
        "serper",
        "tavily",
        "brave",
        "google_places",
        "apollo",
        "prospeo",
        "cufinder",
        "hunter",
        "zerobounce",
        "anthropic",
        "openai",
        "fallback_openai_compat",
    }
)


def is_allowed(provider: str) -> bool:
    normalized = provider.strip().lower()
    if normalized not in KNOWN_PROVIDER_NAMES:
        return False
    if FREE_ONLY_LOCKDOWN:
        return False
    allowlist = {str(name).strip().lower() for name in settings.PAID_PROVIDER_ALLOWLIST}
    return normalized in allowlist


def guard(provider: str, capability: str) -> bool:
    """Return whether this call is allowed; denied calls remain visible in ledger."""
    normalized = provider.strip().lower()
    if normalized == "gemini":
        allowed = (capability == "final_evidence_validation"
                   and settings.GEMINI_DAILY_CALL_CAP > 0 and settings.GEMINI_RPM > 0)
        if allowed:
            return True
        reason = ("final_validator_only_and_daily_cap_zero" if capability != "final_evidence_validation"
                  or settings.GEMINI_DAILY_CALL_CAP <= 0 else "final_validator_rpm_zero")
        record_call(normalized, capability, ProviderStatus.BLOCKED, reason)
        return False

    if normalized in KNOWN_PROVIDER_NAMES and FREE_ONLY_LOCKDOWN:
        record_call(
            normalized,
            capability,
            ProviderStatus.BLOCKED,
            "disabled_by_free_only_policy",
        )
        return False

    if is_allowed(normalized):
        return True

    record_call(
        normalized,
        capability,
        ProviderStatus.BLOCKED,
        "disabled_by_free_only_policy",
    )
    return False
