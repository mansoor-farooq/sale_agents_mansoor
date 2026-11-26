from __future__ import annotations

import asyncio

from sources.waterfall import FieldWaterfallExecutor


def test_field_waterfall_stops_on_verified_and_respects_budget():
    executor = FieldWaterfallExecutor()
    called: list[str] = []

    async def resolver(source_code: str, _field: str):
        called.append(source_code)
        if source_code == "LAYER_G_WEBSITE":
            return {"value": None, "failureReason": "No email on website"}
        if source_code == "LAYER_E_SEARCH":
            return {"value": "ceo@acme.pk", "qualityStatus": "VERIFIED"}
        return {"value": "fallback@acme.pk", "qualityStatus": "VERIFIED"}

    res = asyncio.run(
        executor.run_field_waterfall(
            target_field="businessEmail",
            steps=[
                {"order": 1, "sourceCode": "LAYER_G_WEBSITE", "condition": "IF_MISSING", "costCredits": 1},
                {"order": 2, "sourceCode": "LAYER_E_SEARCH", "condition": "IF_MISSING", "costCredits": 2},
                {"order": 3, "sourceCode": "LAYER_I_B2B", "condition": "IF_MISSING", "costCredits": 5},
            ],
            stop_criteria="VERIFIED",
            max_credits=10,
            resolver=resolver,
        )
    )

    assert res["winningSourceCode"] == "LAYER_E_SEARCH"
    assert res["creditsUsed"] == 2
    assert called == ["LAYER_G_WEBSITE", "LAYER_E_SEARCH"]
    assert res["logs"][0]["status"] == "MISS"
    assert res["logs"][1]["status"] == "HIT"
