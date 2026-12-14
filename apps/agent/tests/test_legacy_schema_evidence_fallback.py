"""Compatibility coverage for local databases predating evidence tables."""

from contextlib import contextmanager

from tools.db import DatabaseClient


ORG = "00000000-0000-0000-0000-000000000001"
COMPANY = "00000000-0000-0000-0000-000000000002"


class _MissingEvidenceTable(Exception):
    sqlstate = "42P01"


def test_missing_evidence_tables_do_not_rollback_real_company_persistence(monkeypatch):
    statements: list[str] = []

    class Cursor:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def execute(self, sql, params=()):
            statements.append(sql)
            if 'INSERT INTO "SourceDocument"' in sql:
                raise _MissingEvidenceTable('relation "SourceDocument" does not exist')

        def fetchone(self):
            return None

    class Connection:
        def cursor(self):
            return Cursor()

    @contextmanager
    def connection(self):
        yield Connection()

    monkeypatch.setattr(DatabaseClient, "connection", connection)
    company = {
        "id": COMPANY,
        "name": "Example Foods",
        "domain": "example.test",
        "source_url": "https://example.test/",
        "raw_data": {
            "evidence_sources": [{
                "id": "doc-1",
                "org_id": ORG,
                "url": "https://example.test/",
                "content_hash": "hash",
                "retrieved_at": "2026-12-12T00:00:00+00:00",
                "text": "RAW PAGE MUST NOT BE PERSISTED",
            }],
            "evidence_claims": [],
        },
    }

    result = DatabaseClient().upsert_company(ORG, company)

    assert result == COMPANY
    assert company["_persistence_warnings"]
    warning = company["_persistence_warnings"][0]
    assert "0012_claims_evidence" in warning
    assert "retained only in lead metadata" in warning
    assert any('INSERT INTO "Company"' in sql for sql in statements)
    assert "RAW PAGE MUST NOT BE PERSISTED" not in str(statements)
    assert "ROLLBACK TO SAVEPOINT evidence_persistence" in statements
