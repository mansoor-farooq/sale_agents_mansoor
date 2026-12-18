"""S2 tests: L5 extraction core (B1, B2, B3, B4, B6, email decoding) behind EXTRACT_L5_PATTERNS."""

from __future__ import annotations

import asyncio

import pytest

import config
from models.company import EnrichedCompany
from sources.layer_g_website import WebsiteAnalyzerSource
from tools.crawler import CrawlResult
from tools.scraper import parse_html_content


@pytest.fixture
def l5_on(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L5_PATTERNS", True)


@pytest.fixture
def l5_off(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L5_PATTERNS", False)


def test_flag_off_preserves_legacy_behavior(l5_off):
    filler = "x " * 8000  # > 15,000 chars
    html = f"<html><body><p>{filler}</p><footer>Call (021) 3512 3456</footer></body></html>"
    page = parse_html_content("https://example.pk/contact", html)
    assert len(page.text) <= 15000
    assert "(021) 3512 3456" not in page.phones


def test_b3_jsonld_claims_survive_with_verbatim_excerpt(l5_on):
    html = """
    <html><head>
    <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"Organization","name":"Cherish Foods","telephone":"+92-21-35123456","email":"info@cherishfoods.pk"}
    </script>
    </head><body><p>Welcome to Cherish Foods</p></body></html>
    """
    page = parse_html_content("https://cherishfoods.pk/", html)
    phone_claims = [c for c in page.claims if c["field"] == "phone"]
    assert phone_claims, "Expected JSON-LD phone claim to survive"
    assert any((c.get("excerpt") or c.get("passage") or "") in html for c in phone_claims)


def test_b1_full_text_scanned_beyond_15000_chars(l5_on):
    filler = "word " * 3500  # ~17,500 chars
    html = f"<html><body><main>{filler}</main><footer><p>Hotline: 0300-1234567</p></footer></body></html>"
    page = parse_html_content("https://example.pk/", html)
    assert len(page.text) <= 15000  # preview remains capped
    assert any("3001234567" in p.replace("-", "").replace(" ", "") for p in page.phones)


def test_b2_whatsapp_variants_and_verbatim_excerpt(l5_on, monkeypatch):
    html = """
    <html><body>
      <a href="https://wa.me/923001234567">Chat on WhatsApp</a>
      <a href="https://api.whatsapp.com/send?phone=923219876543">WA Support</a>
      <div class="wa-widget" data-whatsapp="0333-5556677">WhatsApp Us</div>
      <p>WhatsApp: 0345-1112233</p>
    </body></html>
    """
    page = parse_html_content("https://example.pk/contact", html)
    wa_claims = [c for c in page.claims if c["field"] == "whatsapp"]
    assert len(wa_claims) >= 3
    for c in wa_claims:
        excerpt = c.get("excerpt") or c.get("passage") or ""
        assert excerpt and (excerpt in html or excerpt in page.text)

    source = WebsiteAnalyzerSource()
    company = EnrichedCompany(name="Example Co", website="https://example.pk", domain="example.pk", source_url="https://example.pk")

    async def fake_crawl(*args, **kwargs):
        return CrawlResult(pages=[page], not_read=[])

    monkeypatch.setattr("sources.layer_g_website.crawl_site", fake_crawl)
    monkeypatch.setattr(source.cache, "get", lambda *a, **kw: None)
    result, _ = asyncio.run(source.enrich(company))
    assert result.whatsapp_number == "+923001234567"
    assert result.has_whatsapp_business is True


def test_b4_pk_phone_patterns_and_negatives(l5_on):
    html = """
    <html><body>
      <p>Karachi: (021) 3512 3456</p>
      <p>UAN: +92-21-111-222-333</p>
      <p>Direct: 92 300 1234567</p>
      <p>Sales: 0300-7654321 / 2</p>
      <p>CNIC: 42101-1234567-1</p>
      <p>Date: 2026-12-18 | Year: 2025 | Order: ORD-12345678 | Width: 1200px</p>
    </body></html>
    """
    page = parse_html_content("https://example.pk/contact", html)
    joined = " ".join(page.phones)
    assert "02135123456" in joined.replace(" ", "").replace("-", "").replace("(", "").replace(")", "")
    assert "111222333" in joined.replace(" ", "").replace("-", "")
    assert "3001234567" in joined.replace(" ", "").replace("-", "")
    assert "3007654321" in joined.replace(" ", "").replace("-", "")
    assert "3007654322" in joined.replace(" ", "").replace("-", "")
    assert "42101" not in joined
    assert "2026" not in joined
    assert "12345678" not in joined


def test_email_cfemail_and_obfuscated_decoding(l5_on):
    # cfemail for "info@cherishfoods.pk" with key 0x2a:
    # 2a ^ ord(c) -> 2a 43 44 4c 45 6a 49 42 4f 58 43 59 42 4c 45 45 4e 59 04 5a 41
    cf_hex = "2a43444c456a49424f584359424c45454e59045a41"
    html = f"""
    <html><body>
      <a href="/cdn-cgi/l/email-protection" data-cfemail="{cf_hex}">[email protected]</a>
      <p>Support: sales [at] cherishfoods (dot) pk</p>
    </body></html>
    """
    page = parse_html_content("https://cherishfoods.pk/contact", html)
    assert "info@cherishfoods.pk" in page.emails
    assert "sales@cherishfoods.pk" in page.emails


def test_b6_source_rank_and_conflict_flag(l5_on, monkeypatch):
    p1 = parse_html_content(
        "https://example.pk/",
        "<html><body><footer>Call 0300-1111111</footer></body></html>",
    )
    p2 = parse_html_content(
        "https://example.pk/contact",
        '<html><body><a href="tel:+923212222222">+92 321 2222222</a></body></html>',
    )
    source = WebsiteAnalyzerSource()
    company = EnrichedCompany(name="Example Co", website="https://example.pk", domain="example.pk", source_url="https://example.pk")

    async def fake_crawl(*args, **kwargs):
        return CrawlResult(pages=[p1, p2], not_read=[])

    monkeypatch.setattr("sources.layer_g_website.crawl_site", fake_crawl)
    monkeypatch.setattr(source.cache, "get", lambda *a, **kw: None)
    result, _ = asyncio.run(source.enrich(company))
    # tel: on contact page outranks footer body text
    assert result.main_phone == "+923212222222"
    claims = result.raw_data.get("website_claims") or []
    phone_claims = [c for c in claims if c.get("field") == "phone"]
    assert len(phone_claims) >= 2
    assert any(c.get("conflict") is True for c in phone_claims)
