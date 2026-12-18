from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

from models.company import RawCompany
from sources.waterfall import SourceWaterfall
from tools.layer_merge import merge_layers


def _rc(name, source, **kw):
    return RawCompany(name=name, primary_source=source, source_url=f"https://{source.lower()}.example/{name}", **kw)


def test_earlier_layer_wins_and_later_only_fills_empty_fields():
    a = _rc("Sindh Foods", "LAYER_C", domain="sindhfoods.pk", city="Karachi")
    b = _rc("Sindh Foods Pvt", "LAYER_J", domain="sindhfoods.pk", city="Lahore", main_phone="+92300")
    merged, folded = merge_layers([a, b])
    assert folded == 1 and len(merged) == 1
    assert merged[0].city == "Karachi" and merged[0].main_phone == "+92300"
    assert b.source_url in merged[0].source_urls
    assert merged[0].raw_data["also_found_by"] == ["LAYER_J"]


def test_distinct_companies_and_empty_fields_stay_untouched():
    merged, folded = merge_layers([_rc("A Foods", "X", city="Karachi"), _rc("B Foods", "Y", city="Karachi")])
    assert folded == 0 and [m.name for m in merged] == ["A Foods", "B Foods"]
    assert merged[0].main_email is None


class _Src:
    def __init__(self, code, rows=None, exc=None):
        self.code, self.rows, self.exc = code, rows or [], exc

    async def discover(self, qp):
        if self.exc:
            raise self.exc
        return self.rows

    def record_source_failure(self):
        pass


def test_waterfall_runs_layers_in_order_reports_each_and_dedupes_before_limit():
    wf = SourceWaterfall()
    one = _Src("L1", [_rc("Dup Foods", "L1", domain="dup.pk")])
    two = _Src("L2", [_rc("Dup Foods", "L2", domain="dup.pk"), _rc("Other Foods", "L2", domain="other.pk")])
    empty = _Src("L3")
    boom = _Src("L4", exc=RuntimeError("down"))
    wf.layers_for_discovery_mode = lambda mode: [one, two, empty, boom]
    qp = {"limit": 5, "country": "Pakistan", "org_id": None}
    rows = asyncio.run(wf.discover_companies("INDUSTRY_DISCOVERY", qp, source_configs=[]))
    assert [r.name for r in rows] == ["Dup Foods", "Other Foods"]
    report = qp["_layer_report"]
    assert [(r["order"], r["source"], r["status"]) for r in report] == [
        (1, "L1", "OK"), (2, "L2", "OK"), (3, "L3", "EMPTY"), (4, "L4", "ERROR")]
    assert qp["_layer_duplicates_folded"] == 1
