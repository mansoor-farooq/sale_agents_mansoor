from tools.lead_quality import is_sales_company_candidate, job_signals_enabled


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
