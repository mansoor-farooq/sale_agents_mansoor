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
