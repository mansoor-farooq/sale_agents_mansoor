from __future__ import annotations

from abc import ABC
from datetime import date, datetime, timezone
from typing import Any

import structlog
from pydantic import BaseModel

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from tools.cache_manager import CacheManager
from tools.rate_limiter import RateLimiter


class ProvenanceRecord(BaseModel):
    source: str
    status: str
    source_url: str | None = None
    retrieved_at: datetime
    source_record_date: date | datetime | str | None = None
    license_note: str | None = None
    parser_version: str
    error: str | None = None


def build_provenance_record(
    *,
    source: str,
    status: str,
    source_url: str | None,
    source_record_date: date | datetime | str | None,
    license_note: str | None,
    parser_version: str,
    error: str | None = None,
    retrieved_at: datetime | str | None = None,
) -> dict[str, Any]:
    """Create a consistent source record; retrieved_at is ingestion time only."""
    if isinstance(retrieved_at, str):
        captured_at = datetime.fromisoformat(retrieved_at.replace("Z", "+00:00"))
    else:
        captured_at = retrieved_at or datetime.now(timezone.utc)
    if captured_at.tzinfo is None:
        captured_at = captured_at.replace(tzinfo=timezone.utc)
    return ProvenanceRecord(
        source=source,
        status=status,
        source_url=source_url,
        retrieved_at=captured_at,
        source_record_date=source_record_date,
        license_note=license_note,
        parser_version=parser_version,
        error=error,
    ).model_dump(mode="json")


def attach_provenance(raw_data: dict[str, Any], record: dict[str, Any]) -> None:
    existing = raw_data.get("provenance")
    records = existing if isinstance(existing, list) else ([] if existing is None else [existing])
    raw_data["provenance"] = records
    records.append(record)


def append_run_provenance(query_params: dict[str, Any], record: dict[str, Any]) -> None:
    records = query_params.setdefault("_source_provenance", [])
    if isinstance(records, list):
        records.append(record)


class BaseSource(ABC):
    """Abstract base class for waterfall data source layers."""

    code: str = "BASE_SOURCE"
    name: str = "Base Source"
    layer: int = 0
    reliability: float = 0.7

    # Decay applied per runtime failure; floor prevents reliability reaching zero.
    _RELIABILITY_DECAY: float = 0.05
    _RELIABILITY_FLOOR: float = 0.1

    def __init__(
        self,
        cache: CacheManager | None = None,
        rate_limiter: RateLimiter | None = None,
    ) -> None:
        self.cache = cache or CacheManager()
        self.rate_limiter = rate_limiter or RateLimiter()
        self.logger = structlog.get_logger().bind(source=self.code, layer=self.layer)
        self._runtime_reliability: float = self.reliability

    def record_source_failure(self) -> None:
        """Degrade runtime reliability on each observed failure."""
        self._runtime_reliability = max(
            self._RELIABILITY_FLOOR,
            self._runtime_reliability - self._RELIABILITY_DECAY,
        )
        self.logger.debug(
            "source_reliability_degraded",
            runtime_reliability=round(self._runtime_reliability, 3),
        )

    @property
    def current_reliability(self) -> float:
        return self._runtime_reliability

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        """Discover candidate companies for the given campaign parameters."""
        return []

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        """Enrich a company profile and emit source-attributed BusinessSignals."""
        return company, []
