from __future__ import annotations

import asyncio
import json

import pytest

from bench import capture_golden
from tools.scraper import parse_html_content


def test_capture_saves_only_fetched_public_html_with_timestamp_and_hash(tmp_path, monkeypatch):
    url = "https://alpha.test/contact"
    html = '<html><a href="mailto:info@alpha.test">Email</a></html>'
    manifest = tmp_path / "golden_sites.json"
    manifest.write_text(json.dumps({"sites": [{
        "id": "alpha", "start_url": "https://alpha.test/",
        "pages": [{"url": url, "fixture": "alpha.html", "observed_at": None}],
    }]}), encoding="utf-8")

    async def fake_scrape(target: str, **_kwargs: object):
        assert target == url
        page = parse_html_content(target, html)
        page.retrieved_at = "2026-12-18T00:00:00+00:00"
        return page

    monkeypatch.setattr(capture_golden, "scrape_url", fake_scrape)
    outcomes = asyncio.run(capture_golden.capture(manifest, tmp_path / "fixtures"))

    assert outcomes[0]["outcome"] == "OK"
    assert (tmp_path / "fixtures" / "alpha.html").read_text(encoding="utf-8") == html
    record = json.loads(manifest.read_text(encoding="utf-8"))["sites"][0]["pages"][0]
    assert record["observed_at"] == "2026-12-18T00:00:00+00:00"
    assert len(record["sha256"]) == 64
    with pytest.raises(FileExistsError):
        asyncio.run(capture_golden.capture(manifest, tmp_path / "fixtures"))


def test_capture_rejects_cross_site_url_before_fetch(tmp_path, monkeypatch):
    manifest = tmp_path / "golden_sites.json"
    manifest.write_text(json.dumps({"sites": [{
        "id": "alpha", "start_url": "https://alpha.test/",
        "pages": [{"url": "https://other.test/contact", "fixture": "other.html"}],
    }]}), encoding="utf-8")

    async def forbidden_fetch(*_args: object, **_kwargs: object):
        raise AssertionError("cross-site fetch was attempted")

    monkeypatch.setattr(capture_golden, "scrape_url", forbidden_fetch)
    with pytest.raises(ValueError, match="Disallowed golden URL"):
        asyncio.run(capture_golden.capture(manifest, tmp_path / "fixtures"))
