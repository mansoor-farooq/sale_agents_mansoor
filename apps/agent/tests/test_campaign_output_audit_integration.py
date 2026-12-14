import asyncio
import json
from types import SimpleNamespace

from models.enums import DiscoveryMode
from orchestrator.graph import build_agent_graph
from orchestrator.nodes import campaign_output_audit_node
from tools.crawl_policy import CrawlPolicy


def _state(*, skip_db=False, max_pages=12):
    excerpt = "Head office is located in Karachi."
    return {
        "campaign_id": "campaign-audit-1",
        "org_id": "org-audit-1",
        "mode": DiscoveryMode.INDUSTRY_DISCOVERY.value,
        "config": {"skip_db_persist": skip_db, "audit_max_pages": max_pages},
        "stage_results": {},
        "errors": [],
        "should_fail": False,
        "enriched_companies": [{
            "name": "Buyer Co",
            "domain": "buyer.example.test",
            "website": "https://buyer.example.test/about",
            "raw_data": {
                "website_claims": [{
                    "field": "company.city", "value": "Karachi", "excerpt": excerpt,
                    "source_url": "https://buyer.example.test/about",
                }],
                "website_contacts": [],
            },
        }],
    }


def test_persisted_run_audits_fresh_page_and_strips_raw_text(monkeypatch):
    fetched = []

    async def fake_scrape(url, **kwargs):
        fetched.append(url)
        return SimpleNamespace(
            url=url, final_url=url, outcome="OK",
            text="Head office is located in Karachi.",
            raw_html="<p>Head office is located in Karachi.</p>",
            retrieved_at="2026-12-14T00:00:00+00:00",
        )

    monkeypatch.setattr("orchestrator.nodes.scrape_url", fake_scrape)
    state = _state()
    result = asyncio.run(campaign_output_audit_node(state))
    stage = result["stage_results"]["campaign_output_audit"]
    assert stage["status"] == "COMPLETED"
    assert stage["pages_fetched"] == 1
    assert stage["digest"]["summary"]["claim_counts"]["SUPPORTED"] == 1
    assert fetched == ["https://buyer.example.test/about"]
    assert "Head office is located in Karachi." not in json.dumps(stage)
    assert state["enriched_companies"][0]["raw_data"]["website_claims"][0]["value"] == "Karachi"
    assert stage["paid_provider_calls"] == 0
    assert stage["gemini_calls"] == 0


def test_blocked_fetch_is_visible_and_does_not_call_scraper(monkeypatch):
    called = []

    def blocked(_url):
        return CrawlPolicy.BLOCKED, "robots policy"

    async def fake_scrape(url, **kwargs):
        called.append(url)
        raise AssertionError("blocked URL must not be fetched")

    monkeypatch.setattr("orchestrator.nodes.check_url", blocked)
    monkeypatch.setattr("orchestrator.nodes.scrape_url", fake_scrape)
    result = asyncio.run(campaign_output_audit_node(_state()))
    stage = result["stage_results"]["campaign_output_audit"]
    assert stage["status"] == "BLOCKED"
    assert stage["fetch_failures"] == [{
        "url": "https://buyer.example.test/about",
        "status": "BLOCKED",
        "reason": "robots policy",
    }]
    assert called == []


def test_audit_is_skipped_for_explicit_smoke_runs(monkeypatch):
    async def should_not_fetch(*args, **kwargs):
        raise AssertionError("smoke runs must not fetch audit pages")

    monkeypatch.setattr("orchestrator.nodes.scrape_url", should_not_fetch)
    result = asyncio.run(campaign_output_audit_node(_state(skip_db=True)))
    assert result["stage_results"]["campaign_output_audit"] == {
        "status": "SKIPPED", "reason": "skip_db_persist test/smoke run", "pages_fetched": 0,
    }


def test_audit_url_selection_is_bounded(monkeypatch):
    state = _state(max_pages=1)
    state["enriched_companies"][0]["raw_data"]["website_claims"].append({
        "field": "company.industry", "value": "food", "excerpt": "We make food.",
        "source_url": "https://buyer.example.test/products",
    })
    fetched = []

    async def fake_scrape(url, **kwargs):
        fetched.append(url)
        return SimpleNamespace(url=url, final_url=url, outcome="OK", text="", raw_html="", retrieved_at=None)

    monkeypatch.setattr("orchestrator.nodes.scrape_url", fake_scrape)
    result = asyncio.run(campaign_output_audit_node(state))
    assert result["stage_results"]["campaign_output_audit"]["urls_requested"] == 1
    assert fetched == ["https://buyer.example.test/about"]


def test_audit_does_not_fetch_foreign_claim_hosts(monkeypatch):
    state = _state()
    state["enriched_companies"][0]["raw_data"]["website_claims"].append({
        "field": "company.phone", "value": "+92 21 1234567", "excerpt": "+92 21 1234567",
        "source_url": "https://directory.example/companies/buyer",
    })
    fetched = []

    async def fake_scrape(url, **kwargs):
        fetched.append(url)
        return SimpleNamespace(url=url, final_url=url, outcome="OK", text="", raw_html="", retrieved_at=None)

    monkeypatch.setattr("orchestrator.nodes.scrape_url", fake_scrape)
    asyncio.run(campaign_output_audit_node(state))
    assert "https://directory.example/companies/buyer" not in fetched


def test_graph_places_audit_before_save_result():
    graph = build_agent_graph()
    nodes = graph.get_graph().nodes
    assert "campaign_output_audit" in nodes
    assert "save_result" in nodes
    assert list(nodes).index("campaign_output_audit") < list(nodes).index("save_result")


def test_successful_fetches_are_not_reported_as_failures(monkeypatch):
    async def fake_scrape(url, **kwargs):
        return SimpleNamespace(
            url=url,
            final_url=url,
            outcome="OK",
            text="Head office is located in Karachi.",
            raw_html="<p>Head office is located in Karachi.</p>",
            retrieved_at="2026-12-14T00:00:00+00:00",
        )

    monkeypatch.setattr("orchestrator.nodes.scrape_url", fake_scrape)
    result = asyncio.run(campaign_output_audit_node(_state()))
    stage = result["stage_results"]["campaign_output_audit"]
    assert stage["fetch_results"] == [{
        "url": "https://buyer.example.test/about",
        "status": "OK",
    }]
    assert stage["fetch_failures"] == []

