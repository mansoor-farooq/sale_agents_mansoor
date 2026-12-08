from tools.lead_quality import (
    is_sales_company_candidate,
    is_verified_sales_company_candidate,
    job_signals_enabled,
    verified_only_enabled,
)


def test_sales_quality_rejects_listicles_directories_and_pdf_pages():
    rejected = [
        {
            "name": "Top 18 FMCG Companies in Pakistan (2026)",
            "domain": "bionixus.com",
            "source_url": "https://bionixus.com/fmcg-companies-pakistan",
            "primary_source": "LAYER_E_SEARCH",
        },
        {
            "name": "Amros Pharmaceuticals Members List",
            "domain": "example.com",
            "source_url": "https://example.com/uploads/members.pdf",
            "primary_source": "LAYER_E_SEARCH",
        },
        {
            "name": "Food Manufacturing Directory",
            "domain": "businesslist.pk",
            "source_url": "https://businesslist.pk/category/food-manufacturing/2/city:karachi",
            "primary_source": "LAYER_E_SEARCH",
        },
    ]

    assert all(not is_sales_company_candidate(item)[0] for item in rejected)


def test_sales_quality_accepts_a_real_company_domain():
    company = {
        "name": "Indus Care Pharmaceuticals (Pvt.) Ltd.",
        "domain": "induscarepharma.com.pk",
        "source_url": "https://induscarepharma.com.pk/about",
        "primary_source": "LAYER_E_SEARCH",
    }

    accepted, reason = is_sales_company_candidate(company)

    assert accepted is True
    assert reason is None


def test_job_signals_are_opt_in_for_sales_only_campaigns():
    assert job_signals_enabled({}) is False
    assert job_signals_enabled({"salesOnly": True}) is False
    assert job_signals_enabled({"salesOnly": True, "includeJobSignals": True}) is False
    assert job_signals_enabled({"includeJobSignals": True}) is True
    assert job_signals_enabled({"include_job_signals": True}) is True


def test_verified_only_gate_rejects_job_sources_and_weak_records():
    assert verified_only_enabled({}) is True
    assert verified_only_enabled({"verifiedOnly": False}) is False
    base = {
        "name": "Acme Manufacturing",
        "domain": "acme.pk",
        "source_url": "https://acme.pk/about",
        "primary_source": "LAYER_E_SEARCH",
        "source_reliability": 0.80,
    }
    assert is_verified_sales_company_candidate(base) == (True, None)
    assert is_verified_sales_company_candidate({**base, "primary_source": "LAYER_H_JOBS"}) == (
        False,
        "job_signal_source_not_allowed",
    )
    assert is_verified_sales_company_candidate({**base, "source_reliability": 0.79}) == (
        False,
        "source_reliability_below_verified_threshold",
    )


def test_a9_without_evidence_stays_ungrounded_and_skips_model():
    import asyncio

    from agents.a9_sales_intel import SalesIntelligenceAgent

    class FakeLLM:
        called = False

        async def agenerate(self, **kwargs):
            self.called = True
            return "unsupported pitch"

    llm = FakeLLM()
    result = asyncio.run(SalesIntelligenceAgent(llm=llm).generate_for_company(
        {"name": "Example Company"}, {"primary_service": "ERP"}, [], []
    ))

    assert result.grounded_in_evidence is False
    assert result.recommendedOpeningPitch == "Insufficient evidence to generate pitch"
    assert llm.called is False


def test_a9_evidence_without_source_url_stays_ungrounded():
    import asyncio

    from agents.a9_sales_intel import SalesIntelligenceAgent

    class FakeLLM:
        called = False

        async def agenerate(self, **kwargs):
            self.called = True
            return "unsupported pitch"

    llm = FakeLLM()
    result = asyncio.run(SalesIntelligenceAgent(llm=llm).generate_for_company(
        {"name": "Example Company"}, {"primary_service": "ERP"}, [],
        [{"signal": "Warehouse expansion observed"}],
    ))

    assert result.grounded_in_evidence is False
    assert result.recommendedOpeningPitch == "Insufficient evidence to generate pitch"
    assert llm.called is False


def test_a9_model_failure_is_visible_and_prompt_carries_sourced_evidence():
    import asyncio

    from agents.a9_sales_intel import PITCH_NOT_GENERATED, SalesIntelligenceAgent

    class FakeLLM:
        prompts = []

        async def agenerate(self, **kwargs):
            self.prompts.append(kwargs)
            return None

    llm = FakeLLM()
    result = asyncio.run(SalesIntelligenceAgent(llm=llm).generate_for_company(
        {"name": "Example Company"}, {"primary_service": "ERP"}, [],
        [{"signal": "Warehouse expansion observed", "source_url": "https://example.test/source"}],
    ))

    assert result.grounded_in_evidence is False
    assert result.recommendedOpeningPitch == PITCH_NOT_GENERATED
    assert len(llm.prompts) == 1
    assert "Use ONLY these observed facts" in llm.prompts[0]["user_prompt"]
    assert "https://example.test/source" in llm.prompts[0]["user_prompt"]


def test_freshness_uses_source_date_not_crawl_timestamp():
    from agents.a8_scorer import LeadScoringAgent, resolve_8d_weights
    from datetime import datetime, timedelta, timezone

    agent = LeadScoringAgent()
    weights = resolve_8d_weights(None)
    now = datetime.now(timezone.utc)
    company = {
        "name": "Undated Co",
        "last_researched_at": now.isoformat(),
    }

    undated = agent._score_company(company, [], [], [{"signal": "No date"}], weights, None)
    assert undated.freshness == 40.0

    recent_ev = [{"signal": "Dated", "observed_at": (now - timedelta(days=15)).isoformat()}]
    dated = agent._score_company(company, [], [], recent_ev, weights, None)
    assert dated.freshness == 95.0

    stale_ev = [{"signal": "Old", "observed_at": (now - timedelta(days=400)).isoformat()}]
    stale = agent._score_company(company, [], [], stale_ev, weights, None)
    assert stale.freshness == 40.0


def test_datagama_key_alone_does_not_mark_b2b_configured(monkeypatch):
    from config import settings
    from sources.layer_i_b2b import B2BProviderSource

    for attr in (
        "APOLLO_API_KEY",
        "APOLLO_API_KEY_FALLBACK",
        "PROSPEO_API_KEY",
        "CUFINDER_API_KEY",
        "HUNTER_API_KEY",
    ):
        monkeypatch.setattr(settings, attr, "")
    monkeypatch.setattr(settings, "DATAGAMA_API_KEY", "phantom-key")

    assert B2BProviderSource().is_configured is False


def test_a4_consumes_validated_website_claims_and_ignores_negations():
    from agents.a4_opportunity import DEFAULT_SERVICE_CATALOG, ServiceOpportunityAgent

    agent = ServiceOpportunityAgent()
    wms = next(s for s in DEFAULT_SERVICE_CATALOG if s["code"] == "WMS")

    negated_company = {
        "name": "No Warehouse Co",
        "raw_data": {
            "evidence_claims": [
                {
                    "field": "company.operation",
                    "value": "warehouse",
                    "excerpt": "We do not operate any warehouse or cold chain facility.",
                    "status": "VERIFIED",
                    "basis": "OBSERVED",
                    "source_url": "https://nowarehouse.pk/about",
                }
            ]
        },
    }
    assert agent._evaluate_service_for_company(wms, negated_company, []) is None

    positive_company = {
        "name": "Real Depot Co",
        "raw_data": {
            "evidence_claims": [
                {
                    "field": "company.operation",
                    "value": "warehouse",
                    "excerpt": "We operate a 50,000 sq ft warehouse and distribution depot in Korangi.",
                    "status": "VERIFIED",
                    "basis": "OBSERVED",
                    "source_url": "https://realdepot.pk/about",
                }
            ]
        },
    }
    opp = agent._evaluate_service_for_company(wms, positive_company, [])
    assert opp is not None
    assert opp.service == "WMS"
    assert "https://realdepot.pk/about" in opp.evidence_urls


def test_waterfall_b2b_credit_gate_skips_when_free_dm_exists_or_icp_rejects():
    from datetime import datetime, timedelta, timezone
    from models.company import EnrichedCompany
    from sources.waterfall import SourceWaterfall
    from tools.claims import ClaimRecord
    from tools.eligibility import IcpPolicy

    # 1. Free DM already observed on website -> skip paid B2B
    with_free_dm = EnrichedCompany(
        name="Alpha Foods",
        domain="alphafoods.pk",
        source_url="https://alphafoods.pk",
        raw_data={"website_team_snippets": ["https://alphafoods.pk/team::Ali Khan - CEO"]},
    )
    assert SourceWaterfall._b2b_credit_gate_reason(with_free_dm) == "free_dm_already_observed"

    # 2. ICP policy rejects company (wrong city) -> skip paid B2B
    now = datetime.now(timezone.utc)
    policy = IcpPolicy(id="pilot", version=1, confirmed=True, cities=["Karachi"])
    wrong_city_claim = ClaimRecord(
        id="c1",
        org_id="org-1",
        company_id="comp-1",
        subject_type="COMPANY",
        subject_id="comp-1",
        field="company.city",
        value="Lahore",
        basis="OBSERVED",
        status="VERIFIED",
        source_document_id="doc-1",
        source_url="https://lahoreco.pk/contact",
        source_content_hash="a" * 64,
        excerpt="Located in Lahore",
        observed_at=now - timedelta(days=2),
        retrieved_at=now - timedelta(hours=1),
        valid_until=now + timedelta(days=90),
        reason="Matched on company contact page",
    ).model_dump(mode="json")
    rejected_comp = EnrichedCompany(
        id="comp-1",
        name="Lahore Co",
        domain="lahoreco.pk",
        source_url="https://lahoreco.pk",
        raw_data={"org_id": "org-1", "evidence_claims": [wrong_city_claim]},
    )
    assert (
        SourceWaterfall._b2b_credit_gate_reason(rejected_comp, icp_policy=policy)
        == "eligibility_rejected_before_b2b"
    )

    # 3. No free DM and not rejected -> allowed to proceed to B2B
    eligible_comp = EnrichedCompany(
        id="comp-2",
        name="Karachi Co",
        domain="karachico.pk",
        source_url="https://karachico.pk",
        raw_data={"org_id": "org-1"},
    )
    assert SourceWaterfall._b2b_credit_gate_reason(eligible_comp, icp_policy=policy) is None


def test_a5_extracts_multiline_and_title_first_leadership():
    from agents.a5_dm_finder import DecisionMakerFinderAgent

    snippets = [
        "https://acme.pk/team::Tariq Mehmood\nChief Executive Officer\nManaging Director: Faisal Ahmed",
    ]
    found = DecisionMakerFinderAgent._extract_from_team_snippets(snippets, "comp-1")
    names_roles = {(dm.full_name, dm.job_title) for dm in found}
    assert ("Tariq Mehmood", "Chief Executive Officer") in names_roles
    assert ("Faisal Ahmed", "Managing Director") in names_roles


def test_a5_active_dm_search_uses_dm_queries_and_skips_linkedin():
    import asyncio
    from agents.a5_dm_finder import DecisionMakerFinderAgent

    class _FakeSearch:
        def __init__(self):
            self.queries = []

        async def search(self, query, num=5, country_code=None):
            self.queries.append(query)
            return [
                {
                    "title": "Leadership - Acme Pharma",
                    "link": "https://acmepharma.pk/about",
                    "snippet": "Sana Siddiqui - Operations Manager at Acme Pharma Karachi.",
                },
                {
                    "title": "LinkedIn Profile",
                    "link": "https://www.linkedin.com/in/someone",
                    "snippet": "Ignored Person - CEO",
                },
            ]

    fake_search = _FakeSearch()
    agent = DecisionMakerFinderAgent(search_source=fake_search)
    state = {
        "enriched_companies": [
            {
                "id": "comp-9",
                "name": "Acme Pharma",
                "domain": "acmepharma.pk",
                "country": "Pakistan",
                "raw_data": {},
            }
        ],
        "config": {"enable_active_dm_search": True},
    }
    result = asyncio.run(agent._aexecute(state))
    dms = result["decision_makers"]
    assert fake_search.queries
    assert all("linkedin.com" not in q.lower() for q in fake_search.queries)
    assert any(dm["full_name"] == "Sana Siddiqui" and dm["source_type"] == "LAYER_E_SEARCH" for dm in dms)
    assert all("linkedin.com" not in (dm.get("source_url") or "") for dm in dms)


def test_a9_rejects_llm_pitch_with_fabricated_percentage_or_currency():
    import asyncio
    from agents.a9_sales_intel import PITCH_NOT_GENERATED, SalesIntelligenceAgent

    class _HallucinatingLLM:
        async def agenerate(self, system_prompt, user_prompt, evidence_items=None):
            return "Our WMS will cut your warehouse costs by 40% and save $50,000 a year."

    intel = asyncio.run(
        SalesIntelligenceAgent(llm=_HallucinatingLLM()).generate_for_company(
            {"name": "Real Depot Co"},
            {"primary_service": "WMS", "service_opportunities": []},
            [],
            [{"signal": "Operates a warehouse in Korangi", "source_url": "https://realdepot.pk/about"}],
        )
    )
    assert intel.grounded_in_evidence is False
    assert intel.recommendedOpeningPitch == PITCH_NOT_GENERATED
