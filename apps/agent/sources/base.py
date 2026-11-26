from __future__ import annotations

from abc import ABC
from typing import Any

import structlog

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from tools.cache_manager import CacheManager
from tools.rate_limiter import RateLimiter


class BaseSource(ABC):
    """Abstract base class for waterfall data source layers A-I."""

    code: str = "BASE_SOURCE"
    name: str = "Base Source"
    layer: int = 0
    reliability: float = 0.7

    def __init__(
        self,
        cache: CacheManager | None = None,
        rate_limiter: RateLimiter | None = None,
    ) -> None:
        self.cache = cache or CacheManager()
        self.rate_limiter = rate_limiter or RateLimiter()
        self.logger = structlog.get_logger().bind(source=self.code, layer=self.layer)

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        """Discover candidate companies for the given campaign parameters."""
        return []

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        """Enrich a company profile and emit source-attributed BusinessSignals."""
        return company, []
