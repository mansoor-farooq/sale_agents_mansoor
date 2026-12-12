"""Offline identity-level deduplication tests for the human-review cohort."""

from __future__ import annotations

import json

from bench.review_cohort import build_review_rows, load_review_packet


def _candidate(*, name: str, source_url: str, website: str) -> dict:
    return {
        "name": name,
        "primary_source": "LAYER_L_WIKIDATA",
        "source_url": source_url,
        "website": website,
        "domain": website.split("//", 1)[1].split("/", 1)[0],
        "raw_data": {
            "provenance": [{
                "source": "LAYER_L_WIKIDATA",
                "status": "OK",
                "source_url": source_url,
                "retrieved_at": "2026-12-12T08:00:00+00:00",
                "source_record_date": "2026-12-01",
                "license_note": "CC0",
                "parser_version": "wikidata-sparql-v1",
            }]
        },
    }


def test_same_company_from_two_source_urls_is_kept_once():
    rows = build_review_rows([
        _candidate(
            name="Alpha Foods",
            source_url="https://www.wikidata.org/entity/Q1",
            website="https://alpha.example/",
        ),
        _candidate(
            name=" alpha   foods ",
            source_url="https://www.openstreetmap.org/node/2",
            website="https://alpha-foods.example/",
        ),
    ])

    assert len(rows) == 1
    assert rows[0]["source_url"] == "https://www.wikidata.org/entity/Q1"


def test_different_names_on_same_explicit_domain_are_kept_once():
    rows = build_review_rows([
        _candidate(
            name="Alpha Foods",
            source_url="https://www.wikidata.org/entity/Q1",
            website="https://alpha.example/",
        ),
        _candidate(
            name="Alpha Foods Pakistan",
            source_url="https://www.wikidata.org/entity/Q2",
            website="https://alpha.example/",
        ),
    ])

    assert len(rows) == 1


def test_existing_pending_packet_is_deduped_when_loaded():
    row = build_review_rows([_candidate(
        name="Alpha Foods",
        source_url="https://www.wikidata.org/entity/Q1",
        website="https://alpha.example/",
    )])[0]
    duplicate = {**row, "source_url": "https://www.wikidata.org/entity/Q2"}
    class MemoryPath:
        def read_text(self, **_kwargs):
            return self.payload

    packet = MemoryPath()
    packet.payload = json.dumps({
        "review_status": "PENDING_HUMAN_REVIEW",
        "rows": [row, duplicate],
    })

    loaded = load_review_packet(packet)

    assert len(loaded) == 1


def test_bounded_export_does_not_validate_candidates_after_limit():
    valid = _candidate(
        name="Alpha Foods",
        source_url="https://www.wikidata.org/entity/Q1",
        website="https://alpha.example/",
    )
    malformed = {**valid, "name": "", "company_name": ""}

    rows = build_review_rows([valid, malformed], limit=1)

    assert len(rows) == 1
