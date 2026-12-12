"""Offline campaign coverage for transient A3-to-A8 source text forwarding."""

import asyncio
from datetime import datetime, timedelta, timezone
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

from config import settings
from agents.a3_research import CompanyResearchAgent
from models.company import EnrichedCompany
from tools.claims import build_page_evidence
from tools.llm import LLMClient


NOW = datetime.now(timezone.utc) - timedelta(minutes=5)
ORG_ID = "tenant-transient"
COMPANY_ID = "company-transient"
DOMAIN = "example.test"
LONG_MARKER = "TRANSIENT_PAGE_TEXT_MUST_NOT_BE_SERIALIZED"


class MemoryQuota:
    async def reserve(self, _cap, _rpm):
        return "RESERVED"


class MockGemini:
    def __init__(self):
        self.ainvoke = AsyncMock(side_effect=self._reply)
        self.contexts = []

    async def _reply(self, messages):
        request = json.loads(messages[-1].content)
        claims = request["claims"]
        self.contexts.extend(item["bounded_source_context"] for item in claims)
        return SimpleNamespace(
            content=json.dumps({item["claim_id"]: "SUPPORTED" for item in claims}),
            response_metadata={},
        )


class FakeCache:
    def should_refresh_company(self, _company):
        return True


class FakeWaterfall:
    def __init__(self, pages):
        self.pages = pages

    async def enrich_company(self, company, **_kwargs):
        evidence = build_page_evidence(
            self.pages,
            org_id=ORG_ID,
            company_id=COMPANY_ID,
            company_domain=DOMAIN,
        )
        company.raw_data["evidence_sources"] = evidence["sources"]
        company.raw_data["evidence_claims"] = evidence["claims"]
        company.raw_data["evidence_issues"] = evidence["issues"]
        company._transient_source_documents = evidence["transient_sources"]
        return company, []


def _page(url, text, field, value, excerpt):
    return SimpleNamespace(
        url=url,
        final_url=url,
        text=text,
        raw_html="",
        claims=[{
            "field": field,
            "value": value,
            "passage": excerpt,
            "source_url": url,
            "fetched_at": NOW,
            "method": "visible_text",
        }],
    )


def _fixture_pages():
    about_text = ("Background material. " * 130) + (
        f"{LONG_MARKER} Our head office is located in Karachi."
    )
    contact_text = "Our company manufactures food products for Pakistan."
    return [
        _page(
            f"https://{DOMAIN}/about",
            about_text,
            "city",
            "Karachi",
            "Our head office is located in Karachi.",
        ),
        _page(
            f"https://{DOMAIN}/contact",
            contact_text,
            "operation",
            "manufactures",
            contact_text,
        ),
    ]


def _initial_state():
    return {
        "org_id": ORG_ID,
        "config": {"skip_db_persist": True, "force_refresh": True},
        "raw_companies": [{
            "id": COMPANY_ID,
            "name": "Example Foods",
            "domain": DOMAIN,
            "website": f"https://{DOMAIN}/",
            "source_url": f"https://{DOMAIN}/",
        }],
    }


def test_a3_forwards_full_multipage_documents_to_a8_without_serializing_text(monkeypatch):
    pages = _fixture_pages()
    model = MockGemini()
    monkeypatch.setattr(settings, "GEMINI_DAILY_CALL_CAP", 1)
    monkeypatch.setattr(settings, "GEMINI_RPM", 1)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "offline-dummy-key")
    monkeypatch.setattr("tools.llm._DEFAULT_GEMINI_QUOTA_COUNTER", MemoryQuota())
    monkeypatch.setattr(LLMClient, "_build_chat_model", lambda _self: model)

    a3_result = asyncio.run(CompanyResearchAgent(
        waterfall=FakeWaterfall(pages), cache=FakeCache()
    )._aexecute(_initial_state()))

    company = a3_result["enriched_companies"][0]
    transient = a3_result["transient_source_documents_by_company"][DOMAIN]
    assert {source.url for source in transient} == {
        f"https://{DOMAIN}/about",
        f"https://{DOMAIN}/contact",
    }
    assert len(transient[0].text) > 2000
    assert LONG_MARKER in transient[0].text
    serialized_company = json.dumps(company)
    assert LONG_MARKER not in serialized_company
    assert all("text" not in source for source in company["raw_data"]["evidence_sources"])

    a8_state = {
        "org_id": ORG_ID,
        "config": {"skip_db_persist": True},
        "enriched_companies": a3_result["enriched_companies"],
        "transient_source_documents_by_company": a3_result["transient_source_documents_by_company"],
        "opportunities_by_company": {COMPANY_ID: [{
            "service": "WMS", "confidence": 0.95, "need_status": "CONFIRMED",
        }]},
        "decision_makers_by_company": {COMPANY_ID: []},
        "evidences_by_company": {COMPANY_ID: [{"source_reliability": 0.95}]},
    }
    from orchestrator.nodes import scoring_node

    a8_result = asyncio.run(scoring_node(a8_state))
    validation = a8_result["scored_leads"][0]["metadata"]["evidenceShadow"]["geminiValidation"]

    assert validation["status"] == "OK"
    assert len(validation["verdicts"]) == 2
    assert all(item["accepted"] for item in validation["verdicts"].values())
    assert any("Our head office is located in Karachi." in context for context in model.contexts)
    assert a8_result["transient_source_documents_by_company"] == {}
    assert {source.url for source in transient}.issuperset(
        {f"https://{DOMAIN}/about", f"https://{DOMAIN}/contact"}
    )
    assert LONG_MARKER not in json.dumps(a8_result)


def test_campaign_halt_clears_transient_source_documents():
    from orchestrator.nodes import handle_failure_node

    result = asyncio.run(handle_failure_node({
        "campaign_halted": True,
        "current_stage": "research",
        "status": "PAUSED",
        "transient_source_documents_by_company": {
            DOMAIN: [object()],
        },
    }))

    assert result["transient_source_documents_by_company"] == {}
