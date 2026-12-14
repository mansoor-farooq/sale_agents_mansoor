from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import time
import weakref
from typing import Any

import redis
import structlog

from config import settings

logger = structlog.get_logger()

SECONDS_PER_DAY = 86400

CACHE_TTL_DAYS: dict[str, int] = {
    "company_profile": 30,
    "dm_research": 30,
    "email_verification": 75,
    "phone_verification": 60,
    "website_analysis": 21,
    "social_analysis": 14,
    "job_signals": 7,
    "fbr_atl": 7,
    "search_results": 3,
    "b2b_provider": 30,
    "chamber_directory": 7,
}

SOURCE_TTL_DAYS: dict[str, int] = {
    "official_website": 21,
    "public_registry": 7,
    "public_directory": 7,
}

REDIS_RETRY_BACKOFF_SECONDS = 30.0


class CacheManager:
    """Hybrid Redis + in-memory TTL cache with spec-defined domain TTLs."""

    _instances: weakref.WeakSet["CacheManager"] = weakref.WeakSet()

    def __init__(self, redis_url: str | None = None, prefix: str = "infa:cache") -> None:
        self.redis_url = settings.REDIS_URL if redis_url is None else redis_url
        self.prefix = prefix
        self._memory: dict[str, tuple[float, Any]] = {}
        self._redis_client: redis.Redis | None = None
        self._redis_available: bool | None = None
        self._redis_unavailable_until = 0.0
        # The API cache-clear command can invalidate every live graph/agent cache,
        # including the local fallback used when Redis is unavailable.
        self._instances.add(self)

    def _get_redis(self) -> redis.Redis | None:
        if not self.redis_url:
            return None
        if self._redis_available is False and time.monotonic() < self._redis_unavailable_until:
            return None
        if self._redis_client is None:
            try:
                client = redis.Redis.from_url(
                    self.redis_url,
                    decode_responses=True,
                    socket_connect_timeout=0.4,
                    socket_timeout=0.4,
                )
                client.ping()
                self._redis_client = client
                self._redis_available = True
                self._redis_unavailable_until = 0.0
            except Exception as exc:
                logger.debug("cache_redis_unavailable_using_memory", error=str(exc))
                self._mark_redis_unavailable()
        return self._redis_client

    def _mark_redis_unavailable(self) -> None:
        self._redis_available = False
        self._redis_client = None
        self._redis_unavailable_until = time.monotonic() + REDIS_RETRY_BACKOFF_SECONDS

    def _full_key(self, namespace: str, key: str) -> str:
        return f"{self.prefix}:{namespace}:{key}"

    def get_ttl_seconds(self, namespace: str, ttl_seconds: int | None = None) -> int:
        if ttl_seconds is not None:
            return ttl_seconds
        days = CACHE_TTL_DAYS.get(namespace, 7)
        return days * SECONDS_PER_DAY

    @staticmethod
    def get_source_ttl_seconds(source: str, ttl_seconds: int | None = None) -> int:
        if ttl_seconds is not None:
            return max(1, ttl_seconds)
        return SOURCE_TTL_DAYS.get(source, 7) * SECONDS_PER_DAY

    def get(self, namespace: str, key: str) -> Any | None:
        full_key = self._full_key(namespace, key)
        client = self._get_redis()
        if client is not None:
            try:
                raw = client.get(full_key)
                if raw is not None:
                    return json.loads(raw)
            except Exception as exc:
                logger.debug("cache_redis_get_failed", key=full_key, error=str(exc))
                self._mark_redis_unavailable()

        entry = self._memory.get(full_key)
        if entry is None:
            return None
        expires_at, value = entry
        if time.time() > expires_at:
            self._memory.pop(full_key, None)
            return None
        return value

    def set(
        self,
        namespace: str,
        key: str,
        value: Any,
        ttl_seconds: int | None = None,
    ) -> None:
        full_key = self._full_key(namespace, key)
        ttl = self.get_ttl_seconds(namespace, ttl_seconds)
        self._memory[full_key] = (time.time() + ttl, value)

        client = self._get_redis()
        if client is not None:
            try:
                client.setex(full_key, ttl, json.dumps(value, default=str))
            except Exception as exc:
                logger.debug("cache_redis_set_failed", key=full_key, error=str(exc))
                self._mark_redis_unavailable()

    def delete(self, namespace: str, key: str) -> None:
        full_key = self._full_key(namespace, key)
        self._memory.pop(full_key, None)
        client = self._get_redis()
        if client is not None:
            try:
                client.delete(full_key)
            except Exception:
                self._mark_redis_unavailable()

    @classmethod
    def clear_all(cls, namespaces: list[str] | None = None) -> int:
        """Clear local fallback entries and best-effort Redis keys for all live caches."""
        selected = set(namespaces or [])
        removed = 0
        for instance in list(cls._instances):
            for full_key in list(instance._memory):
                if selected and not any(full_key.startswith(f"{instance.prefix}:{ns}:") for ns in selected):
                    continue
                instance._memory.pop(full_key, None)
                removed += 1

            client = instance._get_redis()
            if client is None:
                continue
            try:
                patterns = [f"{instance.prefix}:*"] if not selected else [
                    f"{instance.prefix}:{ns}:*" for ns in selected
                ]
                # scan_iter is supported by redis-py and avoids blocking Redis with KEYS.
                for pattern in patterns:
                    for key in client.scan_iter(match=pattern):
                        client.delete(key)
            except Exception as exc:
                logger.debug("cache_clear_failed", error=str(exc))
                instance._mark_redis_unavailable()
        return removed

    @staticmethod
    def should_refresh_company(
        company_or_timestamp: dict[str, Any] | datetime | str | None,
        ttl_days: int | None = None,
    ) -> bool:
        """Return True if company profile is missing or older than company_profile TTL."""
        ttl = ttl_days if ttl_days is not None else CACHE_TTL_DAYS["company_profile"]
        if company_or_timestamp is None:
            return True

        ts: Any = company_or_timestamp
        if isinstance(company_or_timestamp, dict):
            ts = (
                company_or_timestamp.get("last_researched_at")
                or company_or_timestamp.get("lastResearchedAt")
            )

        if ts is None:
            return True

        if isinstance(ts, str):
            try:
                ts = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            except ValueError:
                return True

        if not isinstance(ts, datetime):
            return True

        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)

        age = datetime.now(timezone.utc) - ts
        return age >= timedelta(days=ttl)
