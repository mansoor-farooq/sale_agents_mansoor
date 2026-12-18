"""The agent must write NOW() as UTC, the zone Prisma assumes for TIMESTAMP(3) columns."""
from tools import db as db_module


def test_agent_connection_forces_utc_session_timezone(monkeypatch):
    captured = {}

    class FakeConn:
        def commit(self): pass
        def rollback(self): pass
        def close(self): pass

    def fake_connect(dsn, **kwargs):
        captured.update(kwargs)
        return FakeConn()

    monkeypatch.setattr(db_module.psycopg, "connect", fake_connect)
    with db_module.DatabaseClient().connection():
        pass
    assert "timezone=UTC" in captured["options"]
