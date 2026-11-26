from __future__ import annotations

import asyncio
from collections import defaultdict, deque
import time

import redis.asyncio as aioredis
import structlog

from config import settings

logger = structlog.get_logger()

DEFAULT_PROVIDER_RPM: dict[str, int] = {
    "serper": settings.SERPER_REQUESTS_PER_MINUTE,
    "brave": settings.BRAVE_REQUESTS_PER_MINUTE,
    "zerobounce": settings.ZEROBOUNCE_REQUESTS_PER_MINUTE,
    "llm": settings.LLM_REQUESTS_PER_MINUTE,
    "fbr": 20,
    "secp": 15,
    "chambers": 15,
    "website": 25,
    "social": 12,
    "jobs": 15,
    "b2b": 10,
}


class RateLimiter:
    """Async per-provider sliding-window rate limiter with Redis + in-memory fallback."""

    def __init__(self, redis_url: str | None = None) -> None:
        self.redis_url = redis_url or settings.REDIS_URL
        self._windows: dict[str, deque[float]] = defaultdict(deque)
        self._locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self._redis_client: aioredis.Redis | None = None
        self._redis_available: bool | None = None

    async def _get_redis(self) -> aioredis.Redis | None:
        if self._redis_available is False:
            return None
        if self._redis_client is None and self.redis_url:
            try:
                client = aioredis.from_url(
                    self.redis_url,
                    decode_responses=True,
                    socket_connect_timeout=0.4,
                    socket_timeout=0.4,
                )
                await client.ping()
                self._redis_client = client
                self._redis_available = True
            except Exception as exc:
                logger.debug("rate_limiter_redis_unavailable", error=str(exc))
                self._redis_available = False
                self._redis_client = None
        return self._redis_client

    async def acquire(self, provider: str, rpm: int | None = None) -> None:
        limit = max(1, rpm or DEFAULT_PROVIDER_RPM.get(provider.lower(), 30))
        window_seconds = 60.0

        client = await self._get_redis()
        if client is not None:
            try:
                key = f"infa:rl:{provider.lower()}"
                now = time.time()
                cutoff = now - window_seconds
                pipe = client.pipeline()
                pipe.zremrangebyscore(key, 0, cutoff)
                pipe.zcard(key)
                _, count = await pipe.execute()
                if int(count) >= limit:
                    oldest = await client.zrange(key, 0, 0, withscores=True)
                    if oldest:
                        wait_for = max(0.05, (float(oldest[0][1]) + window_seconds) - now)
                        await asyncio.sleep(min(wait_for, 5.0))
                await client.zadd(key, {f"{time.time():.6f}": time.time()})
                await client.expire(key, int(window_seconds) + 5)
                return
            except Exception as exc:
                logger.debug("rate_limiter_redis_fallback", provider=provider, error=str(exc))
                self._redis_available = False

        lock = self._locks[provider.lower()]
        async with lock:
            dq = self._windows[provider.lower()]
            now = time.monotonic()
            while dq and (now - dq[0]) >= window_seconds:
                dq.popleft()
            if len(dq) >= limit:
                wait_for = max(0.01, window_seconds - (now - dq[0]))
                await asyncio.sleep(min(wait_for, 2.0))
                now = time.monotonic()
                while dq and (now - dq[0]) >= window_seconds:
                    dq.popleft()
            dq.append(time.monotonic())
