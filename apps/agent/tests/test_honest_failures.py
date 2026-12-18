"""Phase 1: failures are visible, and one company's facts never leak onto another."""

from __future__ import annotations

import asyncio

import httpx
import pytest

from agents.a2_identity import IdentityResolutionAgent
from agents.a6_enrichment import ContactEnrichmentAgent, email_belongs_to
from config import settings
from orchestrator import nodes
from orchestrator.graph import build_agent_graph
from sources.layer_c_chambers import import_directory_rows
from sources.layer_e_search import SearchEngineSource
from sources.layer_i_b2b import B2BProviderSource
from tools import crawl_policy, scraper
from tools.cache_manager import CacheManager
from tools.db import DatabaseClient, DatabaseError
from tools.identity_matcher import normalize_name
from tools.query_builder import QueryBuilder
from tools.run_context import run_scope
from tools.run_outcome import RunOutcome, decide_run_outcome

ORG = "00000000-0000-0000-0000-000000000001"


def _cache() -> CacheManager:
    return CacheManager(redis_url="redis://127.0.0.1:59999")


def _mock_http(monkeypatch, handler):
    real = httpx.AsyncClient

    def client(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)


# D6, D26 -------------------------------------------------------------------


def test_search_filters_are_not_stored_as_company_facts(monkeypatch):
    async def fake_search(self, query, num=10, country_code=None):
        return [{"title": "Karim Foods", "link": "https://karimfoods.pk/", "snippet": ""}]

    monkeypatch.setattr(SearchEngineSource, "search", fake_search)
    found = asyncio.run(
        SearchEngineSource(cache=_cache()).discover(
            {"industry": "Textile", "city": "Karachi", "area": "Korangi", "limit": 1}
        )
    )

    assert (found[0].industry, found[0].city, found[0].area) == (None, None, None)


def test_import_without_a_city_stays_without_a_city():
    assert import_directory_rows([{"name": "Karim Foods"}])[0].city is None


# D7 ------------------------------------------------------------------------


def test_discovery_queries_cannot_name_the_service_we_sell():
    queries = QueryBuilder().discovery_queries(industry="Textile", city="Karachi")

    assert queries
    with pytest.raises(TypeError):
        QueryBuilder().discovery_queries(service_focuses=["WMS"])


# D10 -----------------------------------------------------------------------


def test_apollo_search_without_lookup_records_no_half_named_person(monkeypatch):
    monkeypatch.setattr(settings, "APOLLO_API_KEY", "test-key")
    seen: list[str] = []

    def handler(request):
        seen.append(request.url.path)
        return httpx.Response(200, json={"people": [{"id": "p1", "first_name": "Sana", "title": "CEO"}]})

    _mock_http(monkeypatch, handler)
    contacts = asyncio.run(B2BProviderSource(cache=_cache()).search_domain_contacts("example.pk"))

    assert contacts == []
    assert seen == []


def test_apollo_two_step_records_the_enriched_person(monkeypatch):
    monkeypatch.setattr(settings, "APOLLO_API_KEY", "test-key")
    monkeypatch.setattr(settings, "APOLLO_ENRICH_PER_COMPANY", 1)

    def handler(request):
        if request.url.path.endswith("api_search"):
            return httpx.Response(200, json={"people": [{"id": "p1", "first_name": "Sana", "title": "CEO"}]})
        return httpx.Response(
            200,
            json={"person": {"name": "Sana Malik", "title": "CEO", "email": "sana.malik@example.pk"}},
        )

    _mock_http(monkeypatch, handler)
    contacts = asyncio.run(B2BProviderSource(cache=_cache()).search_domain_contacts("example.pk"))

    assert [(c["full_name"], c["business_email"]) for c in contacts] == [
        ("Sana Malik", "sana.malik@example.pk")
    ]


# D11 -----------------------------------------------------------------------


@pytest.mark.parametrize(
    "email, owned",
    [
        ("ali.khan@x.pk", True),
        ("akhan@x.pk", True),
        ("alik@x.pk", True),
        ("khalid@x.pk", False),
        ("ali@x.pk", False),
        ("info@x.pk", False),
    ],
)
def test_email_attribution_needs_the_whole_name(email, owned):
    assert email_belongs_to("Ali Khan", email) is owned


def test_named_person_does_not_inherit_the_switchboard():
    out = asyncio.run(
        ContactEnrichmentAgent().arun(
            {
                "enriched_companies": [
                    {
                        "_company_key": "x.pk",
                        "main_phone": "+922134567890",
                        "whatsapp_number": "+923001234567",
                        "raw_data": {"website_emails": ["khalid@x.pk"]},
                    }
                ],
                "decision_makers_by_company": {
                    "x.pk": [{"full_name": "Ali Khan", "source_url": "https://x.pk/team"}]
                },
            }
        )
    )
    person = out["decision_makers_by_company"]["x.pk"][0]

    assert not person.get("business_email")
    assert not person.get("work_phone")
    assert not person.get("whatsapp_business")


# D12 -----------------------------------------------------------------------


def _resolve(*companies):
    return asyncio.run(IdentityResolutionAgent().arun({"raw_companies": list(companies)}))


def test_distinguishing_words_and_urdu_names_survive():
    assert normalize_name("Karim Traders") != normalize_name("Karim Industries")
    assert normalize_name("کریم ٹریڈرز")
    assert normalize_name("Karim Traders (Pvt.) Ltd.") == "karim traders"


@pytest.mark.parametrize(
    "first, second",
    [
        ({"name": "Karim Traders"}, {"name": "Karim Industries"}),
        (
            {"name": "Alpha Foods", "main_phone": "0300-1234567"},
            {"name": "Zed Textiles", "main_phone": "0300-1234567"},
        ),
        (
            {"name": "Alpha Foods", "website": "https://facebook.com/alpha"},
            {"name": "Zed Textiles", "website": "https://facebook.com/zed"},
        ),
    ],
)
def test_different_businesses_are_not_merged(first, second):
    assert len(_resolve(first, second)["deduplicated_companies"]) == 2


def test_shared_phone_is_offered_for_review():
    out = _resolve(
        {"name": "Alpha Foods", "main_phone": "0300-1234567"},
        {"name": "Zed Textiles", "main_phone": "0300-1234567"},
    )

    assert out["stage_results"]["identity_resolve"]["possible_duplicates"][0]["reason"] == "phone"


# D17 -----------------------------------------------------------------------


def test_search_outage_is_recorded_not_just_empty(monkeypatch):
    monkeypatch.setattr(settings, "SERPER_API_KEY", "test-key")
    _mock_http(monkeypatch, lambda request: httpx.Response(429))

    with run_scope(ORG) as calls:
        hits = asyncio.run(SearchEngineSource(cache=_cache()).search("textile karachi"))

    assert hits == []
    assert calls["serper"]["lastFailure"] == "RATE_LIMITED"


def test_a_failed_provider_makes_the_run_partial():
    providers = {"apollo": {"capability": "contacts", "answered": 0, "failed": 3, "lastFailure": "RATE_LIMITED"}}

    assert decide_run_outcome(providers=providers, saved_leads=4, save_failures=0) is RunOutcome.PARTIAL
    assert decide_run_outcome(providers={}, saved_leads=4, save_failures=0) is RunOutcome.COMPLETE
    assert decide_run_outcome(providers={}, saved_leads=0, save_failures=0) is RunOutcome.NO_VERIFIED_RESULTS
    assert decide_run_outcome(providers={}, saved_leads=0, save_failures=2) is RunOutcome.FAILED


def test_unreachable_database_raises_instead_of_looking_empty():
    with pytest.raises(DatabaseError):
        DatabaseClient().get_existing_companies(ORG)


@pytest.mark.parametrize("complete", [True, False])
def test_persistence_sql_builds_with_matching_parameters(monkeypatch, complete):
    from contextlib import contextmanager

    statements: list[tuple[str, tuple]] = []

    class Cursor:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def execute(self, sql, params=()):
            statements.append((sql, params))

        def fetchone(self):
            return None

    class Connection:
        def cursor(self):
            return Cursor()

    @contextmanager
    def fake(self):
        yield Connection()

    monkeypatch.setattr(DatabaseClient, "connection", fake)
    db = DatabaseClient()
    company_id = db.upsert_company(ORG, {"name": "A", "domain": "a.pk", "_research_complete": complete})
    db.persist_lead_bundle(
        ORG,
        None,
        company_id,
        {},
        {},
        [{"full_name": "Ali Khan", "source_url": "https://a.pk/team"}],
        [{"source_url": "https://a.pk"}],
    )
    db.update_campaign_counts(ORG, status="COMPLETED")

    assert statements
    for sql, params in statements:
        assert sql.count("%s") == len(params), sql[:80]


# D18 -----------------------------------------------------------------------


def test_pause_ends_as_paused_not_failed(monkeypatch):
    monkeypatch.setattr(nodes.DatabaseClient, "get_campaign_status", lambda self, campaign_id: "PAUSED")

    result = asyncio.run(build_agent_graph().ainvoke({"campaign_id": ORG, "config": {}}))

    assert result["status"] == "PAUSED"
    assert result["campaign_halted"] is True


def test_resume_during_a_halting_run_starts_it_once_more(monkeypatch):
    import main

    runs: list[str] = []

    class Graph:
        async def ainvoke(self, state):
            runs.append(state["marker"])
            if len(runs) == 1:
                main._restart_requests["c1"] = {"campaign_id": "c1", "marker": "resumed"}
                return {"campaign_halted": True}
            return {}

    monkeypatch.setattr(main, "_get_or_build_graph", lambda app: Graph())
    asyncio.run(main._run_pipeline_in_process({"campaign_id": "c1", "marker": "first"}))

    assert runs == ["first", "resumed"]


# D21, D22 ------------------------------------------------------------------


def test_search_cache_is_per_organisation(monkeypatch):
    monkeypatch.setattr(settings, "SERPER_API_KEY", "test-key")
    requests: list[str] = []

    def handler(request):
        requests.append(str(request.url))
        return httpx.Response(200, json={"organic": [{"link": "https://a.pk", "title": "A"}]})

    _mock_http(monkeypatch, handler)
    source = SearchEngineSource(cache=_cache())
    for org in ("org-one", "org-two", "org-one"):
        with run_scope(org):
            asyncio.run(source.search("same query"))

    assert len(requests) == 2


def test_robots_redirect_to_an_internal_address_is_not_followed(monkeypatch):
    requests: list[str] = []

    def handler(request):
        requests.append(str(request.url))
        return httpx.Response(302, headers={"location": "http://127.0.0.1/robots.txt"})

    async def public(host):
        return True

    _mock_http(monkeypatch, handler)
    monkeypatch.setattr(crawl_policy, "resolves_publicly", public)
    asyncio.run(scraper.PoliteDomainController().check_robots("https://example.test/page"))

    assert requests == ["https://example.test/robots.txt"]


@pytest.mark.parametrize(
    "providers, saved_leads, save_failures, expected",
    [
        pytest.param(
            {"serper": {"capability": "search", "answered": 0, "failed": 3, "lastFailure": "RATE_LIMITED"}},
            0, 0, RunOutcome.FAILED,
            id="total-search-outage-with-no-saved-leads",
        ),
        pytest.param(
            {"web_search": {"capability": "search", "answered": 0, "failed": 1, "lastFailure": "NOT_CONFIGURED"}},
            0, 0, RunOutcome.PARTIAL,
            id="search-not-configured-with-no-saved-leads",
        ),
        pytest.param(
            {
                "serper": {"capability": "search", "answered": 0, "failed": 3, "lastFailure": "RATE_LIMITED"},
                "tavily": {"capability": "search", "answered": 1, "failed": 0, "lastFailure": None},
            },
            4, 0, RunOutcome.PARTIAL,
            id="fallback-answered-with-saved-leads",
        ),
        pytest.param(
            {
                "serper": {"capability": "search", "answered": 0, "failed": 3, "lastFailure": "RATE_LIMITED"},
                "tavily": {"capability": "search", "answered": 1, "failed": 0, "lastFailure": None},
            },
            0, 0, RunOutcome.PARTIAL,
            id="fallback-answered-with-no-saved-leads",
        ),
        pytest.param(
            {"serper": {"capability": "search", "answered": 0, "failed": 3, "lastFailure": "RATE_LIMITED"}},
            2, 0, RunOutcome.PARTIAL,
            id="total-search-outage-with-saved-leads",
        ),
        pytest.param(
            {"apollo": {"capability": "contacts", "answered": 0, "failed": 3, "lastFailure": "RATE_LIMITED"}},
            0, 0, RunOutcome.PARTIAL,
            id="contacts-outage-with-no-saved-leads",
        ),
        pytest.param(
            {}, 3, 1, RunOutcome.PARTIAL,
            id="some-records-saved-and-some-failed",
        ),
    ],
)
def test_run_outcome_follows_failure_precedence(providers, saved_leads, save_failures, expected):
    assert decide_run_outcome(
        providers=providers, saved_leads=saved_leads, save_failures=save_failures
    ) is expected


def test_policy_skip_does_not_hide_an_earlier_provider_failure():
    from tools.run_context import ProviderStatus, merge_ledgers, record_call, run_scope, status_from_exception
    from tools.run_outcome import provider_problems

    request = httpx.Request("GET", "https://example.test")
    refused = httpx.HTTPStatusError("Forbidden", request=request, response=httpx.Response(403, request=request))
    with run_scope() as failed:
        record_call("search", "search", status_from_exception(refused))
    with run_scope() as skipped:
        record_call("search", "search", ProviderStatus.BLOCKED, "disabled_by_free_only_policy")
        record_call("gemini", "validation", ProviderStatus.BLOCKED, "final_validator_rpm_zero")

    assert provider_problems(skipped) == {}
    assert decide_run_outcome(providers=skipped, saved_leads=2, save_failures=0) is RunOutcome.COMPLETE
    assert provider_problems(merge_ledgers(failed, skipped)) == {"search": "ACCESS_DENIED"}
