from __future__ import annotations

import json

from tools import cache_manager


class _FakeRedis:
    def __init__(self, *, ping_error: Exception | None = None, get_error: Exception | None = None):
        self.ping_error = ping_error
        self.get_error = get_error
        self.values: dict[str, str] = {}

    def ping(self):
        if self.ping_error:
            raise self.ping_error
        return True

    def get(self, key: str):
        if self.get_error:
            raise self.get_error
        return self.values.get(key)

    def setex(self, key: str, ttl: int, value: str):
        self.values[key] = value

    def delete(self, key: str):
        self.values.pop(key, None)

    def scan_iter(self, match: str):
        return iter(())


def test_initial_redis_failure_uses_memory_and_retries_after_cooldown(monkeypatch):
    clock = [0.0]
    clients = iter([
        _FakeRedis(ping_error=ConnectionError("offline")),
        _FakeRedis(),
    ])
    created = []

    def from_url(*args, **kwargs):
        client = next(clients)
        created.append(client)
        return client

    monkeypatch.setattr(cache_manager.redis.Redis, "from_url", from_url)
    monkeypatch.setattr(cache_manager.time, "monotonic", lambda: clock[0])
    cache = cache_manager.CacheManager(redis_url="redis://fixture")

    assert cache._get_redis() is None
    assert len(created) == 1
    assert cache._get_redis() is None
    assert len(created) == 1

    clock[0] = cache_manager.REDIS_RETRY_BACKOFF_SECONDS + 1
    assert cache._get_redis() is created[1]
    assert cache._redis_available is True


def test_successful_reconnect_clears_unavailable_backoff(monkeypatch):
    clock = [0.0]
    clients = iter([_FakeRedis(ping_error=ConnectionError("offline")), _FakeRedis()])
    monkeypatch.setattr(cache_manager.redis.Redis, "from_url", lambda *a, **k: next(clients))
    monkeypatch.setattr(cache_manager.time, "monotonic", lambda: clock[0])
    cache = cache_manager.CacheManager(redis_url="redis://fixture")

    cache._get_redis()
    clock[0] = cache_manager.REDIS_RETRY_BACKOFF_SECONDS + 1
    cache._get_redis()

    assert cache._redis_unavailable_until == 0.0
    assert cache._redis_available is True


def test_redis_operation_failure_enters_backoff_then_recovers(monkeypatch):
    clock = [0.0]
    broken = _FakeRedis(get_error=ConnectionError("dropped"))
    recovered = _FakeRedis()
    recovered.values["infa:cache:search_results:key"] = json.dumps({"ok": True})
    clients = iter([broken, recovered])
    monkeypatch.setattr(cache_manager.redis.Redis, "from_url", lambda *a, **k: next(clients))
    monkeypatch.setattr(cache_manager.time, "monotonic", lambda: clock[0])
    cache = cache_manager.CacheManager(redis_url="redis://fixture")

    assert cache.get("search_results", "key") is None
    assert cache._redis_available is False
    assert cache.get("search_results", "key") is None

    clock[0] = cache_manager.REDIS_RETRY_BACKOFF_SECONDS + 1
    assert cache.get("search_results", "key") == {"ok": True}
    assert cache._redis_available is True


def test_empty_redis_url_never_attempts_connection(monkeypatch):
    from_url = lambda *a, **k: (_ for _ in ()).throw(AssertionError("must not connect"))
    monkeypatch.setattr(cache_manager.redis.Redis, "from_url", from_url)
    cache = cache_manager.CacheManager(redis_url="")

    cache.set("search_results", "key", {"ok": True})
    assert cache.get("search_results", "key") == {"ok": True}
