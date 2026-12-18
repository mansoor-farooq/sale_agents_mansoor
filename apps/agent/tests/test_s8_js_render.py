"""S8 tests: L4 JS render fallback behind EXTRACT_L4_RENDER (default OFF)."""

from __future__ import annotations

import config
from tools.scraper import ScrapedPage, is_refusal_or_captcha, should_js_render


def test_s8_flag_off_never_triggers_js_render(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L4_RENDER", False)
    page = ScrapedPage(url="https://example.pk/contact", status_code=200, text="")
    assert should_js_render(page) is False


def test_s8_flag_on_triggers_on_empty_or_zero_contact_and_skips_refusal(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L4_RENDER", True)
    empty_page = ScrapedPage(url="https://example.pk/", status_code=200, text="Loading...")
    assert should_js_render(empty_page) is True

    refusal_page = ScrapedPage(url="https://example.pk/", status_code=403, text="", raw_html="Forbidden")
    assert is_refusal_or_captcha(403, "Forbidden") is True
    assert should_js_render(refusal_page) is False

    captcha_page = ScrapedPage(url="https://example.pk/", status_code=200, text="", raw_html='<div class="g-recaptcha"></div>')
    assert should_js_render(captcha_page) is False


def test_s8_scrape_url_renders_at_most_two_pages_per_domain(monkeypatch):
    import asyncio
    from tools import scraper

    monkeypatch.setattr(config.settings, "EXTRACT_L4_RENDER", True)
    scraper._L4_RENDERS.clear()
    calls = []

    async def fake_http(url, *a, **k):
        return scraper.ScrapedPage(url=url, final_url=url, status_code=200, text="", outcome=scraper.OK)

    async def fake_render(url, *a, **k):
        calls.append(url)
        return scraper.ScrapedPage(url=url, final_url=url, status_code=200, text="x" * 500, outcome=scraper.OK)

    monkeypatch.setattr(scraper, "_fetch_http", fake_http)
    monkeypatch.setattr(scraper, "_fetch_rendered", fake_render)
    for i in range(4):
        asyncio.run(scraper.scrape_url(f"https://js.pk/p{i}"))
    assert len(calls) == 2


def test_s8_flag_off_never_renders(monkeypatch):
    import asyncio
    from tools import scraper

    monkeypatch.setattr(config.settings, "EXTRACT_L4_RENDER", False)
    monkeypatch.setattr(config.settings, "SCRAPER_BROWSER_FALLBACK", False)
    scraper._L4_RENDERS.clear()

    async def fake_http(url, *a, **k):
        return scraper.ScrapedPage(url=url, final_url=url, status_code=200, text="", outcome=scraper.OK)

    async def boom(*a, **k):
        raise AssertionError("render must not run")

    monkeypatch.setattr(scraper, "_fetch_http", fake_http)
    monkeypatch.setattr(scraper, "_fetch_rendered", boom)
    asyncio.run(scraper.scrape_url("https://js.pk/p"))
