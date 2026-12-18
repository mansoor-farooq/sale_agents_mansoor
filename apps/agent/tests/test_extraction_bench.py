from __future__ import annotations

import asyncio
import json

import pytest

from bench.run_extraction_bench import run_benchmark


def test_offline_benchmark_scores_source_backed_contacts_without_network(tmp_path):
    html = '<html><a href="mailto:info@alpha.test">Email</a><a href="tel:021-35061280">Call</a></html>'
    (tmp_path / "alpha.html").write_text(html, encoding="utf-8")
    manifest = {
        "schema_version": 1,
        "approval_status": "APPROVED",
        "sites": [{
            "id": "alpha",
            "name": "Alpha Foods",
            "start_url": "https://alpha.test/",
            "pages": [{
                "url": "https://alpha.test/",
                "fixture": "alpha.html",
                "observed_at": "2026-12-18T00:00:00+00:00",
            }],
            "expected": {
                "email": {"reviewed": True, "values": [{"value": "info@alpha.test", "source_url": "https://alpha.test/", "observed_at": "2026-12-18T00:00:00+00:00"}]},
                "phone": {"reviewed": True, "values": [{"value": "+922135061280", "source_url": "https://alpha.test/", "observed_at": "2026-12-18T00:00:00+00:00"}]},
            },
            "must_not_appear": {"email": ["ghost@alpha.test"]},
        }],
    }
    manifest_path = tmp_path / "golden_sites.json"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    report = asyncio.run(run_benchmark(manifest_path, fixture_root=tmp_path))

    assert report["site_count"] == 1
    assert report["pages"] == 1
    assert report["fields"]["email"]["precision"] == 1.0
    assert report["fields"]["email"]["recall"] == 1.0
    assert report["fields"]["phone"]["recall"] == 1.0
    assert report["invented_count"] == 0
    assert report["must_not_appear_count"] == 0


def test_benchmark_rejects_unapproved_manifest_and_fixture_escape(tmp_path):
    manifest_path = tmp_path / "golden_sites.json"
    manifest_path.write_text(json.dumps({"schema_version": 1, "approval_status": "PENDING", "sites": []}), encoding="utf-8")
    with pytest.raises(ValueError, match="approved"):
        asyncio.run(run_benchmark(manifest_path, fixture_root=tmp_path))

    manifest_path.write_text(json.dumps({
        "schema_version": 1,
        "approval_status": "APPROVED",
        "sites": [{"id": "escape", "name": "Escape", "start_url": "https://escape.test/",
                   "pages": [{"url": "https://escape.test/", "fixture": "../outside.html", "observed_at": "2026-12-18T00:00:00+00:00"}],
                   "expected": {}, "must_not_appear": {}}],
    }), encoding="utf-8")
    with pytest.raises(ValueError, match="outside fixture root"):
        asyncio.run(run_benchmark(manifest_path, fixture_root=tmp_path))


def test_unverifiable_output_is_reported_without_calling_it_invented(tmp_path):
    (tmp_path / "alpha.html").write_text(
        '<script type="application/ld+json">{"@type":"Organization","address":{"streetAddress":"One Street","addressLocality":"Lahore"}}</script>',
        encoding="utf-8",
    )
    manifest_path = tmp_path / "golden_sites.json"
    manifest_path.write_text(json.dumps({
        "schema_version": 1, "approval_status": "APPROVED",
        "sites": [{"id": "alpha", "name": "Alpha Foods", "start_url": "https://alpha.test/",
                   "pages": [{"url": "https://alpha.test/", "fixture": "alpha.html",
                              "observed_at": "2026-12-18T00:00:00+00:00"}],
                   "expected": {}, "must_not_appear": {}}],
    }), encoding="utf-8")

    report = asyncio.run(run_benchmark(manifest_path, fixture_root=tmp_path))

    assert report["ungrounded_count"] == 1
    assert report["invented_count"] is None
