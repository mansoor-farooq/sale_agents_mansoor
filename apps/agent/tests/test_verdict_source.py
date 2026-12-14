import asyncio
from unittest.mock import AsyncMock, Mock

import pytest

from sources.verdict_source import CapabilityDisabled, VerdictSource


class OfflineRateLimiter:
    async def acquire(self, provider: str, rpm: int | None = None) -> None:
        return None


def _source() -> VerdictSource:
    return VerdictSource(cache_manager=object(), rate_limiter=OfflineRateLimiter())


def _provenance(signal: dict) -> dict:
    return signal["metadata"]["provenance"]


def test_clean_m365_domain_emits_audited_classification_and_founder_signal(monkeypatch):
    import engine.domain_audit as domain_audit
    import engine.verify as verify
    import research.find_founders as find_founders

    monkeypatch.setattr(
        domain_audit,
        "audit_domain",
        lambda domain: {
            "domain": domain,
            "score": 100,
            "grade": "A",
            "partial": False,
            "checks": [
                {"id": "mx", "status": "pass", "detail": "M365 MX"},
                {"id": "spf", "status": "pass", "detail": "SPF published"},
            ],
        },
    )
    monkeypatch.setattr(
        verify,
        "resolve_mx",
        lambda domain: ("tenant.mail.protection.outlook.com", "ok"),
    )
    monkeypatch.setattr(
        find_founders,
        "confirm_founder",
        lambda domain: {
            "domain": domain,
            "email": "founder@testdomain.com",
            "name": "Test Founder",
            "title": "Founder",
            "mx": "tenant.mail.protection.outlook.com",
        },
    )

    async def run():
        source = _source()
        audit = await source._audit_domain("testdomain.com")
        classification = await source._classify_domain_safe("testdomain.com")
        founder = await source._confirm_founder("testdomain.com")
        return audit, classification, founder

    audit, classification, founder = asyncio.run(run())

    assert {signal.signal_type for signal in audit} == {"domain_audit"}
    assert all(_provenance(signal.model_dump())["status"] == "ok" for signal in audit)
    assert classification.metadata["classification"] == "business"
    assert classification.metadata["catch_all"] == "unknown"
    assert founder is not None
    assert founder.signal_type == "founder_confirmation"
    assert founder.metadata["email"] == "founder@testdomain.com"
    assert founder.metadata["verification"] == "M365 HTTPS; not SMTP"
    assert "login.microsoftonline.com" in founder.source_url


def test_no_contacts_domain_keeps_not_found_website_failures_visible(monkeypatch):
    from tools import crawl_policy, scraper
    from tools.scraper import ScrapedPage

    async def not_found(url: str, **kwargs):
        return ScrapedPage(
            url=url,
            final_url=url,
            status_code=404,
            outcome="NOT_FOUND",
            error="HTTP 404",
        )

    monkeypatch.setattr(scraper, "scrape_url", not_found)
    monkeypatch.setattr(
        crawl_policy,
        "check_url",
        lambda url: (crawl_policy.CrawlPolicy.ALLOWED_AUTOMATED, ""),
    )
    source = _source()
    source._pace_request = AsyncMock()

    signals = asyncio.run(source._website_harvest("testdomain.com"))

    assert signals
    assert all(signal.signal_type == "website_page" for signal in signals)
    assert all(signal.metadata["outcome"] == "NOT_FOUND" for signal in signals)
    assert all(_provenance(signal.model_dump())["status"] == "error" for signal in signals)
    assert not [signal for signal in signals if signal.signal_type == "published_email"]


def test_failed_dns_is_visible_and_records_source_failure(monkeypatch):
    import engine.domain_audit as domain_audit
    import engine.verify as verify

    def fail_audit(domain: str):
        raise RuntimeError("DNS timeout")

    monkeypatch.setattr(domain_audit, "audit_domain", fail_audit)
    monkeypatch.setattr(verify, "resolve_mx", lambda domain: (None, "dnsfail"))
    source = _source()
    failure = Mock(wraps=source.record_source_failure)
    monkeypatch.setattr(source, "record_source_failure", failure)

    async def run():
        audit = await source._audit_domain("testdomain.com")
        classification = await source._classify_domain_safe("testdomain.com")
        return audit, classification

    audit, classification = asyncio.run(run())

    assert failure.call_count == 1
    assert "DNS timeout" in audit[0].signal
    assert _provenance(audit[0].model_dump())["status"] == "error"
    assert classification.metadata["mx_status"] == "dnsfail"
    assert _provenance(classification.model_dump())["status"] == "error"


def test_risky_capabilities_raise_with_their_flag_names():
    source = _source()

    async def run():
        with pytest.raises(CapabilityDisabled) as bing_error:
            await source._bing_search("testdomain.com email")
        with pytest.raises(CapabilityDisabled) as smtp_error:
            await source._verify_smtp("person@testdomain.com")
        return bing_error.value, smtp_error.value

    bing_error, smtp_error = asyncio.run(run())

    assert bing_error.flag == "ENABLE_BING_SEARCH"
    assert smtp_error.flag == "ENABLE_SMTP_PROBE"


def test_non_m365_domain_does_not_promote_a_founder(monkeypatch):
    import research.find_founders as find_founders

    called = Mock(return_value=None)
    monkeypatch.setattr(find_founders, "confirm_founder", called)

    founder = asyncio.run(_source()._confirm_founder("testdomain.com"))

    assert founder is None
    called.assert_called_once_with("testdomain.com")


def test_website_contact_is_emitted_with_the_page_url(monkeypatch):
    from tools import crawl_policy, scraper
    from tools.scraper import ScrapedPage
    import research.contact_audit as contact_audit

    contact_url = "https://testdomain.com/contact"
    html = "<html><body><a href='mailto:info@testdomain.com'>Contact</a></body></html>"

    async def fake_scrape(url: str, **kwargs):
        if url == contact_url:
            return ScrapedPage(
                url=url,
                final_url=url,
                status_code=200,
                raw_html=html,
                text="Contact info@testdomain.com",
                outcome="OK",
            )
        return ScrapedPage(
            url=url,
            final_url=url,
            status_code=404,
            outcome="NOT_FOUND",
            error="HTTP 404",
        )

    monkeypatch.setattr(scraper, "scrape_url", fake_scrape)
    monkeypatch.setattr(
        contact_audit,
        "extract_contacts",
        lambda page_html, locals_wanted: {"info@testdomain.com"},
    )
    monkeypatch.setattr(contact_audit, "strip_tags", lambda page_html: "Contact")
    monkeypatch.setattr(
        crawl_policy,
        "check_url",
        lambda url: (crawl_policy.CrawlPolicy.ALLOWED_AUTOMATED, ""),
    )
    source = _source()
    source._pace_request = AsyncMock()

    async def run():
        page_signals = await source._website_harvest("testdomain.com")
        contact_signals = []
        for page in source._harvested_pages["testdomain.com"]:
            if page["html"]:
                contact_signals.extend(
                    await source._extract_contacts(page["html"], page["url"], "testdomain.com")
                )
        return page_signals, contact_signals

    page_signals, contact_signals = asyncio.run(run())

    assert any(signal.metadata.get("outcome") == "OK" for signal in page_signals)
    assert len(contact_signals) == 1
    assert contact_signals[0].signal_type == "published_email"
    assert contact_signals[0].raw_text == "info@testdomain.com"
    assert contact_signals[0].source_url == contact_url


def test_soft_signals_preserve_gravatar_and_m365_provenance(monkeypatch):
    import engine.soft_signals as soft_signals
    import engine.verify as verify

    monkeypatch.setattr(verify, "resolve_mx", lambda domain: ("mx.testdomain.com", "ok"))
    monkeypatch.setattr(
        soft_signals,
        "gather",
        lambda email, mx: {
            "signal": "real",
            "source": "microsoft365",
            "detail": "M365 confirms this account exists",
            "sources": [
                {"source": "gravatar", "signal": "real", "detail": "avatar"},
                {"source": "microsoft365", "signal": "real", "detail": "confirmed"},
            ],
        },
    )

    signals = asyncio.run(_source()._soft_signals("person@testdomain.com"))

    assert {signal.metadata["provider"] for signal in signals} == {"gravatar", "microsoft365"}
    assert all(_provenance(signal.model_dump())["status"] == "ok" for signal in signals)
    by_provider = {signal.metadata["provider"]: signal for signal in signals}
    assert "gravatar.com" in by_provider["gravatar"].source_url
    assert "login.microsoftonline.com" in by_provider["microsoft365"].source_url
