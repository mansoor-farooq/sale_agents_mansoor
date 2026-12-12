"""Offline tests for the source-backed human-review cohort exporter."""

from __future__ import annotations

import json
import csv
from io import StringIO

import pytest

from bench.review_cohort import build_review_rows, load_candidates, load_review_packet, write_review_rows


class MemoryPath:
    def __init__(self, name, storage=None):
        self.name = name
        self.storage = storage if storage is not None else {}

    @property
    def suffix(self):
        return "." + self.name.rsplit(".", 1)[1] if "." in self.name else ""

    @property
    def parent(self):
        return self

    def mkdir(self, **_kwargs):
        return None

    def write_text(self, value, **_kwargs):
        self.storage[self.name] = value
        return len(value)

    def read_text(self, **_kwargs):
        return self.storage[self.name]

    def open(self, *_args, **_kwargs):
        mode = _args[0] if _args else "r"
        if "w" not in mode:
            return StringIO(self.storage.get(self.name, ""))
        storage = self.storage
        name = self.name

        class MemoryWriter(StringIO):
            def close(self):
                storage[name] = self.getvalue()
                super().close()

        return MemoryWriter()


def _candidate(*, source_url="https://www.wikidata.org/entity/Q1", website="https://alpha.example/"):
    return {
        "name": "Alpha Foods",
        "primary_source": "LAYER_L_WIKIDATA",
        "source_url": source_url,
        "website": website,
        "domain": "alpha.example" if website else "",
        "city": "Karachi",
        "industry": "food industry",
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


def test_review_rows_preserve_provenance_and_leave_labels_blank():
    rows = build_review_rows([_candidate()])
    assert len(rows) == 1
    row = rows[0]
    assert row["review_status"] == "PENDING_HUMAN_REVIEW"
    assert row["official_domain_confirmed"] == ""
    assert row["label_source"] == ""
    assert row["retrieved_at"] != row["source_record_date"]
    assert row["source_url"] == "https://www.wikidata.org/entity/Q1"
    assert row["domain"] == "alpha.example"


def test_review_rows_dedupe_by_source_url_and_domain_and_apply_limit():
    duplicate = _candidate()
    second = _candidate(source_url="https://www.wikidata.org/entity/Q2", website="https://beta.example/")
    second["name"] = "Beta Foods"
    second["domain"] = "beta.example"
    assert [row["company_name"] for row in build_review_rows([duplicate, duplicate, second], limit=1)] == ["Alpha Foods"]
    assert len(build_review_rows([duplicate, duplicate, second], limit=150)) == 2


@pytest.mark.parametrize("candidate, message", [
    ({**_candidate(), "primary_source": "LAYER_E_SEARCH"}, "unsupported source"),
    ({**_candidate(), "source_url": ""}, "invalid source_url"),
    ({**_candidate(), "website": "", "domain": "alpha.example"}, "domain without"),
    ({**_candidate(), "domain": "other.example"}, "does not match"),
    ({**_candidate(), "raw_data": {}}, "missing provenance"),
    ({**_candidate(), "name": "", "company_name": ""}, "company name"),
    ({**_candidate(), "raw_data": {"provenance": [{
        **_candidate()["raw_data"]["provenance"][0], "status": "ERROR"
    }]}}, "candidate-ready"),
])
def test_untrusted_or_malformed_candidates_fail_visibly(candidate, message):
    with pytest.raises(ValueError, match=message):
        build_review_rows([candidate])


def test_output_requires_explicit_non_seed_gold_path():
    rows = build_review_rows([_candidate()])
    storage = {}
    with pytest.raises(ValueError, match="seed/gold"):
        write_review_rows(rows, MemoryPath("gold.csv", storage))
    output = MemoryPath("review.json", storage)
    write_review_rows(rows, output)
    payload = json.loads(output.read_text(encoding="utf-8"))
    assert payload["review_status"] == "PENDING_HUMAN_REVIEW"
    assert payload["rows"][0]["official_domain_confirmed"] == ""


def test_load_candidates_accepts_list_and_companies_object():
    storage = {}
    list_path = MemoryPath("list.json", storage)
    list_path.write_text(json.dumps([_candidate()]), encoding="utf-8")
    object_path = MemoryPath("object.json", storage)
    object_path.write_text(json.dumps({"companies": [_candidate()]}), encoding="utf-8")
    assert len(load_candidates(list_path)) == 1
    assert len(load_candidates(object_path)) == 1


def test_provenance_source_mismatch_is_rejected():
    candidate = _candidate()
    candidate["raw_data"]["provenance"][0]["source"] = "LAYER_J_OSM"
    with pytest.raises(ValueError, match="provenance source"):
        build_review_rows([candidate])


def test_pending_review_packet_round_trips_to_csv_without_labels():
    rows = build_review_rows([_candidate()])
    storage = {}
    packet = MemoryPath("review.json", storage)
    csv_path = MemoryPath("review.csv", storage)
    write_review_rows(rows, packet)
    loaded = load_review_packet(packet)
    write_review_rows(loaded, csv_path)
    exported = list(csv.DictReader(StringIO(storage["review.csv"])))
    assert len(exported) == 1
    assert exported[0]["review_status"] == "PENDING_HUMAN_REVIEW"
    assert exported[0]["official_domain_confirmed"] == ""
    assert exported[0]["label_source"] == ""
    assert exported[0]["labeler"] == ""
    assert exported[0]["review_reason"] == ""


@pytest.mark.parametrize("mutation, message", [
    ({"review_status": "APPROVED"}, "PENDING_HUMAN_REVIEW"),
    ({"labeler": "human@example.test"}, "labels must remain blank"),
])
def test_tampered_review_packet_is_rejected(mutation, message):
    storage = {}
    packet = MemoryPath("tampered.json", storage)
    payload = {"review_status": "PENDING_HUMAN_REVIEW", "rows": build_review_rows([_candidate()])}
    payload["rows"][0].update(mutation)
    packet.write_text(json.dumps(payload), encoding="utf-8")
    with pytest.raises(ValueError, match=message):
        load_review_packet(packet)
