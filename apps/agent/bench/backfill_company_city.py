"""Backfill Company.city/province from an already-saved fullAddress.

Dry-run by default (prints what would change). Pass --apply to write.
Only fills NULL columns, never overwrites, and only when the address ends in
"..., City, Province[, PK]" (see tools/address_parts.py). Unknown stays empty.

    .venv\\Scripts\\python.exe bench\\backfill_company_city.py [--apply]
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tools.address_parts import parse_city_province  # noqa: E402
from tools.db import DatabaseClient  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="write changes (default: dry-run)")
    args = ap.parse_args()

    changes: list[tuple[str, str, str | None, str | None, str | None]] = []
    with DatabaseClient().connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                'SELECT id, name, "fullAddress", city, province FROM "Company" '
                'WHERE "fullAddress" IS NOT NULL AND (city IS NULL OR province IS NULL)'
            )
            for row in cur.fetchall():
                city, province = parse_city_province(row["fullAddress"])
                new_city = city if row["city"] is None else None
                new_prov = province if row["province"] is None else None
                if new_city or new_prov:
                    changes.append((str(row["id"]), row["name"], row["fullAddress"], new_city, new_prov))

            for cid, name, addr, c, p in changes:
                print(f"{'APPLY' if args.apply else 'DRY'} {name}: city={c!r} province={p!r} <- {addr!r}")
                if args.apply:
                    cur.execute(
                        'UPDATE "Company" SET city = COALESCE(city, %s), province = COALESCE(province, %s), '
                        '"updatedAt" = NOW() WHERE id = %s::uuid',
                        (c, p, cid),
                    )
        if args.apply:
            conn.commit()
    print(f"{len(changes)} compan{'y' if len(changes) == 1 else 'ies'} {'updated' if args.apply else 'would change'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
