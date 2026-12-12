from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any

import httpx
import structlog

from config import settings

logger = structlog.get_logger()

ACCESS_PAUSE_STATUSES = frozenset({401, 403, 429})

# Connector codes as declared by the classes in sources/.
SOURCE_CODES = (
    "LAYER_A_INTERNAL",
    "LAYER_B_REGISTRIES",
    "LAYER_C_CHAMBERS",
    "LAYER_D_SECP",
    "LAYER_E_SEARCH",
    "LAYER_F_SOCIAL",
    "LAYER_G_WEBSITE",
    "LAYER_H_JOBS",
    "LAYER_I_B2B",
)

# Optional public sources are registered separately so the stable A-I legacy
# connector contract remains intact while an unavailable tenant registry still
# fails closed for every source a campaign can explicitly select.
OPTIONAL_PUBLIC_SOURCE_CODES = (
    "LAYER_J_OSM",
    "LAYER_L_WIKIDATA",
)

# Codes that older seeds and cloned organizations still hold in SourceConfig.
LEGACY_SOURCE_CODES = {
    "LAYER_B_FBR": "LAYER_B_REGISTRIES",
    "LAYER_D_SEARCH": "LAYER_E_SEARCH",
    "LAYER_E_WEBSITE": "LAYER_G_WEBSITE",
    "LAYER_G_JOBS": "LAYER_H_JOBS",
}


def sanitize_incident_text(text: str | None) -> str:
    if not text:
        return "Source connector error"
    cleaned = re.sub(
        r"([?&](?:api_key|apikey|token|secret|password|key)=)[^&\s]+",
        r"\1[REDACTED]",
        text,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"(Bearer\s+)[A-Za-z0-9._-]+", r"\1[REDACTED]", cleaned, flags=re.IGNORECASE)
    return cleaned[:480]


def is_source_runnable(source_cfg: dict[str, Any] | None, now: datetime | None = None) -> tuple[bool, str | None]:
    """Verify source is enabled, approved, not killed/paused, and outside Retry-After/circuit cooldown."""
    if source_cfg is None:
        return True, None
    if source_cfg.get("registryUnavailable"):
        return False, "registry_unavailable"
    if source_cfg.get("killSwitch"):
        return False, "kill_switch_active"
    if not source_cfg.get("isActive", True):
        return False, "disabled"
    if source_cfg.get("permissionStatus", "APPROVED") != "APPROVED":
        return False, f"permission_{source_cfg.get('permissionStatus')}"
    health = source_cfg.get("healthStatus", "HEALTHY")
    if health in ("PAUSED_INCIDENT", "KILLED"):
        return False, f"health_{health}"

    ref_now = now or datetime.now(timezone.utc)
    for field in ("retryAfterAt", "circuitOpenUntil"):
        val = source_cfg.get(field)
        if isinstance(val, str):
            try:
                val = datetime.fromisoformat(val.replace("Z", "+00:00"))
            except ValueError:
                val = None
        if isinstance(val, datetime):
            if val.tzinfo is None:
                val = val.replace(tzinfo=timezone.utc)
            if val > ref_now:
                return False, f"cooldown_{field}"
    return True, None


def build_source_registry(source_configs: list[dict[str, Any]] | None) -> dict[str, dict[str, Any]]:
    """Index tenant source rows by connector code.

    Legacy codes map to the current one. If two rows describe one connector, the
    blocked row wins, so a kill switch set on either of them still holds.
    """
    registry: dict[str, dict[str, Any]] = {}
    for row in source_configs or []:
        code = row.get("code")
        if not code:
            continue
        code = LEGACY_SOURCE_CODES.get(code, code)
        if code not in registry or is_source_runnable(registry[code])[0]:
            registry[code] = row
    return registry


def source_skip_reason(registry: dict[str, dict[str, Any]], code: str) -> str | None:
    """Why a connector must not run, or None. An empty registry restricts nothing."""
    if not registry:
        return None
    if code not in registry:
        return "not_registered"
    return is_source_runnable(registry[code])[1]


def unavailable_source_registry() -> list[dict[str, Any]]:
    """Fail closed when tenant source controls cannot be read."""
    return [
        {"code": code, "registryUnavailable": True}
        for code in (*SOURCE_CODES, *OPTIONAL_PUBLIC_SOURCE_CODES)
    ]


class SourceGuard:
    """Reports source sync success/failure and auto-pauses connectors on 401/403/429 or circuit trip."""

    def __init__(self, org_id: str | None = None) -> None:
        self.org_id = org_id
        self.paused_codes: set[str] = set()

    def _endpoint(self) -> str | None:
        base = (settings.API_CALLBACK_URL or "").strip()
        if not base:
            return None
        if base.endswith("/progress"):
            return base[:-9] + "/source-event"
        return base.rstrip("/") + "/source-event"

    async def report_event(
        self,
        source_code: str,
        event_type: str,
        *,
        http_status: int | None = None,
        incident_type: str | None = None,
        summary: str | None = None,
        retry_after_sec: int | None = None,
        records_fetched: int = 0,
        duration_ms: int | None = None,
    ) -> None:
        if not self.org_id:
            return
        if event_type == "ACCESS_PAUSED":
            self.paused_codes.add(source_code)

        url = self._endpoint()
        if not url:
            return
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if settings.INTERNAL_AGENT_SECRET.strip():
            headers["x-internal-secret"] = settings.INTERNAL_AGENT_SECRET.strip()

        payload = {
            "orgId": self.org_id,
            "sourceCode": source_code,
            "eventType": event_type,
            "httpStatus": http_status,
            "incidentType": incident_type,
            "summary": sanitize_incident_text(summary) if summary else None,
            "retryAfterSec": retry_after_sec,
            "recordsFetched": records_fetched,
            "durationMs": duration_ms,
        }
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                await client.post(url, headers=headers, json=payload)
        except Exception as exc:
            logger.debug("source_guard_callback_skipped", source=source_code, error=str(exc))

    async def handle_http_error(
        self,
        source_code: str,
        status_code: int,
        detail: str,
        retry_after_sec: int | None = None,
    ) -> bool:
        """Return True if the connector was paused due to 401/403/429."""
        if status_code in ACCESS_PAUSE_STATUSES:
            incident_type = "RATE_LIMITED" if status_code == 429 else "AUTH_DENIED"
            await self.report_event(
                source_code,
                "ACCESS_PAUSED",
                http_status=status_code,
                incident_type=incident_type,
                summary=detail,
                retry_after_sec=retry_after_sec,
            )
            return True
        await self.report_event(
            source_code,
            "SYNC_FAILED",
            http_status=status_code,
            summary=detail,
        )
        return False
