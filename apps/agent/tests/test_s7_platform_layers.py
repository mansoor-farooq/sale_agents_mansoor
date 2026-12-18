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
