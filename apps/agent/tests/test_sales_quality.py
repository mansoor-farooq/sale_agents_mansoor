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
