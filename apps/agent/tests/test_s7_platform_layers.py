"""S7 tests: L1 platform fingerprint & L2 structured extraction behind flags."""

from __future__ import annotations

import config
from tools.page_facts import detect_platform
from tools.scraper import parse_html_content


def test_s7_platform_detection_and_unknown_fallback():
    assert detect_platform('<link href="https://cdn.shopify.com/s/files/1/app.js">') == "SHOPIFY"
    assert detect_platform('<script src="/wp-content/plugins/woocommerce/js/cart.js"></script>') == "WOOCOMMERCE"
    assert detect_platform('<link rel="stylesheet" href="/wp-content/themes/x/style.css">') == "WORDPRESS"
    assert detect_platform('<script id="__NEXT_DATA__" type="application/json">{}</script>') == "NEXT_SPA"
    assert detect_platform('<input type="hidden" name="__VIEWSTATE" value="abc" />') == "ASPNET_IIS"
    assert detect_platform('<script src="https://static.wixstatic.com/x.js"></script>') == "WIX"
    assert detect_platform('<script src="https://static1.squarespace.com/x.js"></script>') == "SQUARESPACE"
    assert detect_platform("") == "UNKNOWN"


def test_s7_malformed_jsonld_never_crashes(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L2_STRUCTURED", True)
    html = '<html><head><script type="application/ld+json">{bad json</script></head><body><p>Hi</p></body></html>'
    page = parse_html_content("https://example.pk/", html)
    assert page.status_code == 200


_MICRODATA = (
    '<html><body><div itemscope itemtype="https://schema.org/LocalBusiness">'
    '<span itemprop="name">Acme Foods</span>'
    '<a itemprop="telephone" href="tel:+92-42-111-222-333">+92-42-111-222-333</a>'
    '<span itemprop="email">sales@acme.pk</span>'
    '<div itemprop="address"><span itemprop="streetAddress">12 Mall Road</span></div>'
    '</div><div itemscope itemtype="https://schema.org/Person"><span itemprop="telephone">0300-1234567</span></div>'
    "</body></html>"
)


def test_s7_flags_off_keep_old_behavior(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L1_FINGERPRINT", False)
    monkeypatch.setattr(config.settings, "EXTRACT_L2_STRUCTURED", False)
    page = parse_html_content("https://acme.pk/", _MICRODATA)
    assert page.platform == ""
    assert not [c for c in page.claims if c["method"] == "microdata"]


def test_s7_l1_sets_platform_only_when_flag_on(monkeypatch):
    html = '<html><body><link href="https://cdn.shopify.com/a.css"></body></html>'
    monkeypatch.setattr(config.settings, "EXTRACT_L1_FINGERPRINT", True)
    assert parse_html_content("https://x.pk/", html).platform == "SHOPIFY"
    assert parse_html_content("https://x.pk/", "<html><body>hi</body></html>").platform == "PLAIN_HTML"
    assert parse_html_content("https://x.pk/", "").platform == "UNKNOWN"


def test_s7_l2_microdata_claims_are_verbatim_and_org_scoped(monkeypatch):
    monkeypatch.setattr(config.settings, "EXTRACT_L2_STRUCTURED", True)
    page = parse_html_content("https://acme.pk/", _MICRODATA)
    micro = {(c["field"], c["value"]): c for c in page.claims if c["method"] == "microdata"}
    assert ("phone", "+92-42-111-222-333") in micro
    assert ("email", "sales@acme.pk") in micro
    assert ("address", "12 Mall Road") in micro
    assert ("phone", "0300-1234567") not in micro  # Person scope is not company data
    for claim in micro.values():
        assert claim["passage"] in _MICRODATA
