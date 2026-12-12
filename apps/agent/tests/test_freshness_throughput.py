"""Offline regressions for freshness, retries, and bounded website crawling."""

import asyncio
from datetime import datetime, timedelta, timezone
import hashlib

import httpx

from tools import cache_manager, crawler, scraper

NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)


def test_http_cache_revalidates_etag_304_without_replacing_body_hash_or_record_date(monkeypatch):
    url = "https://freshness-cache.example.test/about"
    key = hashlib.sha256(url.encode()).hexdigest()
    cache = scraper._HTTP_CACHE
    cache.delete("website_http", key)
    responses = [
        httpx.Response(200, headers={"content-type": "text/html", "etag": '"v1"',
                                      "last-modified": "Wed, 10 Dec 2026 12:00:00 GMT"},
                       text="<html><title>Example</title><body>Company public information.</body></html>",
                       request=httpx.Request("GET", url)),
        httpx.Response(304, headers={}, request=httpx.Request("GET", url)),
    ]
    requests = []

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, target, headers):
            requests.append((target, dict(headers)))
            return responses.pop(0)

    async def allowed(*_args):
        return None, 0.0

    async def no_wait(*_args):
        return None

    monkeypatch.setattr(scraper, "_gate", allowed)
    monkeypatch.setattr(scraper, "_http_client", lambda *_args, **_kwargs: FakeClient())
    monkeypatch.setattr(scraper, "_DOMAIN_CONTROLLER", scraper.PoliteDomainController(max_per_domain=1, base_delay_sec=0))
    monkeypatch.setattr(scraper._DOMAIN_CONTROLLER, "wait_turn", no_wait)
    monkeypatch.setattr(scraper, "_SOURCE_CIRCUITS", scraper.SourceCircuitBreaker())

    first = asyncio.run(scraper._fetch_http(url, 5, False))
    assert first.cache_status == "STORED"
    stored = cache.get("website_http", key)
    stored["source_record_date"] = "2026-12-01"
    cache.set("website_http", key, stored, 600)

    second = asyncio.run(scraper._fetch_http(url, 5, False))
    cached_after = cache.get("website_http", key)
    assert requests[1][1]["If-None-Match"] == '"v1"'
    assert requests[1][1]["If-Modified-Since"] == "Wed, 10 Dec 2026 12:00:00 GMT"
    assert second.text == first.text
    assert second.content_hash == first.content_hash == cached_after["content_hash"]
    assert second.cache_status == "REVALIDATED_304"
    assert second.source_record_date == "2026-12-01" == cached_after["source_record_date"]
    assert cached_after["retrieved_at"] == second.retrieved_at
    cache.delete("website_http", key)


def test_source_and_claim_ttl_expiry_marks_claim_stale_and_excludes_it_from_eligibility():
    from tools.claims import ClaimProposal, SourceDocument, validate_claim
    from tools.eligibility import IcpPolicy, evaluate_eligibility

    later = NOW + timedelta(days=2)

    def make_claim(field, value, ttl=30):
        source = SourceDocument.from_text(
            org_id="org", company_id="company", url="https://company.example.test/about",
            text=value, retrieved_at=NOW, source_type="official_website", ttl_days=ttl,
        )
        proposal = ClaimProposal(org_id="org", company_id="company", subject_id="company",
            subject_type="COMPANY", field=field, value=value, source_document_id=source.id, excerpt=value)
        return validate_claim(proposal, source, company_domain="company.example.test", now=later)

    stale = make_claim("company.city", "Karachi", ttl=1)
    assert stale.status == "STALE"
    assert stale.ttl_days == 1
    assert stale.valid_until == NOW + timedelta(days=1)
    assert cache_manager.CacheManager.get_source_ttl_seconds("official_website") == 21 * 86400

    claims = [
        make_claim("company.entity_type", "operating_business"),
        stale,
        make_claim("company.industry", "FMCG"),
        make_claim("company.operation", "manufacturing"),
        make_claim("company.email", "sales@company.example.test"),
    ]
    decision = evaluate_eligibility(org_id="org", company_id="company", claims=claims,
        policy=IcpPolicy(confirmed=True, cities=["Karachi"], industries=["FMCG"],
            target_services=["WMS"], operational_terms=["manufacturing"], named_person_required=False),
        exclusion_checked=True, now=later)
    assert decision.outcome == "NEEDS_EVIDENCE"
    assert next(rule for rule in decision.rules if rule.rule_id == "E3").result == "UNKNOWN"
    assert stale.id not in {claim_id for rule in decision.rules for claim_id in rule.claim_ids}


def test_cache_ttl_expiration_returns_miss_without_redis(monkeypatch):
    cache = cache_manager.CacheManager(redis_url="")
    now = [100.0]
    monkeypatch.setattr(cache_manager.time, "time", lambda: now[0])
    cache.set("website_analysis", "tenant:company", {"content_hash": "hash"}, ttl_seconds=2)
    assert cache.get("website_analysis", "tenant:company") == {"content_hash": "hash"}
    now[0] += 3
    assert cache.get("website_analysis", "tenant:company") is None


def test_public_http_cache_keeps_memory_bounded():
    cache = scraper.PublicHttpCache(max_bytes=5)
    cache.set("website_http", "first", {"body": "12345"}, 60)
    cache.set("website_http", "second", {"body": "abcde"}, 60)
    assert cache._stored_bytes <= 5
    assert cache.get_stale("website_http", "first") is None
    assert cache.get("website_http", "second")["body"] == "abcde"


def test_per_host_semaphore_never_exceeds_configured_concurrency():
    async def run():
        controller = scraper.PoliteDomainController(max_per_domain=2, base_delay_sec=0)
        semaphore = controller.semaphore_for("same.example.test")
        active = 0
        peak = 0

        async def worker():
            nonlocal active, peak
            async with semaphore:
                active += 1
                peak = max(peak, active)
                await asyncio.sleep(0.01)
                active -= 1

        await asyncio.gather(*(worker() for _ in range(12)))
        return peak

    assert asyncio.run(run()) == 2


def test_crawler_retries_429_retry_after_and_transient_5xx_with_backoff(monkeypatch):
    async def run_sequence(items):
        waits = []
        calls = 0

        async def fake_sleep(seconds):
            waits.append(seconds)

        async def fetch(*_args, **_kwargs):
            nonlocal calls
            item = items[min(calls, len(items) - 1)]
            calls += 1
            return item

        monkeypatch.setattr(crawler.asyncio, "sleep", fake_sleep)
        page, outcome = await crawler._fetch_with_retries(
            "https://retry.example.test/", fetch,
            crawler.CrawlLimits(max_retries=2, backoff_sec=1), False,
            asyncio.get_running_loop().time() + 10, None,
        )
        return page, outcome, calls, waits

    page429, out429, calls429, waits429 = asyncio.run(run_sequence([
        scraper.ScrapedPage(url="https://retry.example.test/", status_code=429,
                            outcome=scraper.RATE_LIMITED, retry_after_sec=2),
        scraper.ScrapedPage(url="https://retry.example.test/", status_code=200),
    ]))
    assert out429 == scraper.OK and page429.status_code == 200
    assert calls429 == 2 and waits429 == [2.0]

    page5xx, out5xx, calls5xx, waits5xx = asyncio.run(run_sequence([
        scraper.ScrapedPage(url="https://retry.example.test/", status_code=503, outcome=scraper.HTTP_ERROR),
        scraper.ScrapedPage(url="https://retry.example.test/", status_code=200),
    ]))
    assert out5xx == scraper.OK and page5xx.status_code == 200
    assert calls5xx == 2 and waits5xx == [1]


def test_source_circuit_breaker_reports_trip_open_and_recovers_after_cooldown():
    now = [100.0]
    breaker = scraper.SourceCircuitBreaker(threshold=2, cooldown_sec=10, clock=lambda: now[0])
    assert breaker.before_request("source.example") == (True, "CLOSED")
    assert breaker.record("source.example", success=False) == "CLOSED"
    assert breaker.record("source.example", success=False) == "TRIPPED"
    assert breaker.before_request("source.example") == (False, "OPEN")
    now[0] += 10
    assert breaker.before_request("source.example") == (True, "HALF_OPEN")
    assert breaker.before_request("source.example") == (False, "OPEN")
    assert breaker.record("source.example", success=True) == "CLOSED"
    assert breaker.before_request("source.example") == (True, "CLOSED")


def test_circuit_open_is_visible_in_crawl_evidence(monkeypatch):
    def allowed_url(*_args):
        return scraper.crawl_policy.CrawlPolicy.ALLOWED_AUTOMATED, None

    async def fetch(url, **_kwargs):
        return scraper.ScrapedPage(url=url, outcome="CIRCUIT_OPEN", circuit_status="OPEN")

    monkeypatch.setattr(crawler.crawl_policy, "check_url", allowed_url)
    result = asyncio.run(crawler.crawl_site("https://visible-circuit.example.test/",
        fetch=fetch, limits=crawler.CrawlLimits(max_pages=1, max_seconds=1)))
    evidence = result.summary()["not_read"]
    assert evidence == [{"url": "https://visible-circuit.example.test/", "outcome": "CIRCUIT_OPEN",
                         "circuit_status": "OPEN"}]


def test_website_scrape_path_uses_only_mock_transport_and_no_paid_provider_calls(monkeypatch):
    url = "https://offline-only.example.test/"
    client_calls = []

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, target, headers):
            client_calls.append((target, headers))
            return httpx.Response(200, headers={"content-type": "text/html"},
                text="<html><body>Offline mocked company website.</body></html>",
                request=httpx.Request("GET", target))

    async def allowed(*_args):
        return None, 0.0

    async def no_wait(*_args):
        return None

    monkeypatch.setattr(scraper, "_gate", allowed)
    monkeypatch.setattr(scraper, "_http_client", lambda *_args, **_kwargs: FakeClient())
    monkeypatch.setattr(scraper, "_DOMAIN_CONTROLLER", scraper.PoliteDomainController(max_per_domain=1, base_delay_sec=0))
    monkeypatch.setattr(scraper._DOMAIN_CONTROLLER, "wait_turn", no_wait)
    monkeypatch.setattr(scraper, "_SOURCE_CIRCUITS", scraper.SourceCircuitBreaker())
    result = asyncio.run(scraper._fetch_http(url, 5, False))
    assert result.outcome == scraper.OK
    assert result.cache_status == "STORED"
    assert len(client_calls) == 1
    assert client_calls[0][1] == {"User-Agent": scraper.USER_AGENT}
