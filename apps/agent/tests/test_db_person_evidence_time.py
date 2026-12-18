from datetime import datetime, timezone

from tools.db import _as_utc, _should_update_person_field


def test_naive_database_timestamp_is_treated_as_utc():
    database_time = datetime(2026, 12, 16, 10, 0, 0)
    incoming_time = "2026-12-16T10:00:01+00:00"

    assert _as_utc(database_time) == datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)
    assert _should_update_person_field("VERIFIED", "old value", incoming_time, database_time)


def test_first_verified_person_claim_is_not_blocked_by_insert_updated_at():
    assert _should_update_person_field(
        "VERIFIED",
        "",
        "2026-12-16T10:00:00+00:00",
        None,
    )


def test_older_verified_claim_does_not_replace_existing_value():
    assert not _should_update_person_field(
        "VERIFIED",
        "existing value",
        "2026-12-16T09:59:59+00:00",
        datetime(2026, 12, 16, 10, 0, 0),
    )
