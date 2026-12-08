import asyncio

from models.enums import AgentStage, DiscoveryMode, JobStatus, NeedStatus
from orchestrator.graph import build_agent_graph


def test_full_a1_to_a9_pipeline_mocked(monkeypatch):
    # Prevent external network / DNS / DB calls during deterministic pipeline test
    async def fake_scrape_url(url, **kwargs):
        from tools.scraper import ScrapedPage

        return ScrapedPage(
            url=url,
            final_url=url,
            status_code=200,
            title="Indus Care Pharmaceuticals - Leadership & Contact",
            text="Leadership: Kamran Qureshi - CFO. Contact info@induscarepharma.com.pk",
            emails=["info@induscarepharma.com.pk"],
            phones=["+92-21-35061280"],
            tech_stack_signals=["WordPress", "Tally ERP"],
            has_ecommerce=False,
            scrape_method="httpx",
        )

    async def fake_search(self, query, num=10):
        return []

    monkeypatch.setattr("sources.layer_g_website.scrape_url", fake_scrape_url)
    monkeypatch.setattr("sources.layer_e_search.SearchEngineSource.search", fake_search)
    monkeypatch.setattr("tools.email_verify._check_mx_sync", lambda domain: (True, "mx_found"))
    monkeypatch.setattr("config.settings.ZEROBOUNCE_API_KEY", "")

    graph = build_agent_graph()
    result = asyncio.run(
        graph.ainvoke(
            {
                "campaign_id": "camp_e2e_1",
                "org_id": "org_e2e_1",
                "mode": DiscoveryMode.SOURCE_IMPORT.value,
                "config": {
                    "skip_db_persist": True,
                    "includeJobSignals": True,
                    "seed_companies": [
                        {
                            "name": "Indus Care Pharmaceuticals (Pvt.) Ltd.",
                            "website": "https://induscarepharma.com.pk",
                            "domain": "induscarepharma.com.pk",
                            "city": "Karachi",
                            "industry": "Pharmaceuticals",
                            "source_url": "https://induscarepharma.com.pk",
                            "primary_source": "LAYER_C_CHAMBERS",
                            "raw_data": {
                                "job_postings": [
                                    {
                                        "title": "FBR E-Invoicing & ERP Officer",
                                        "description": "Manage FBR digital invoicing and warehouse stock",
                                        "source_url": "https://www.rozee.pk/job/101",
                                    }
                                ]
                            },
                        }
                    ],
                },
                "stage_results": {},
                "errors": [],
                "should_fail": False,
            }
        )
    )

    assert result["status"] == JobStatus.COMPLETED.value
    assert result["current_stage"] == AgentStage.COMPLETED.value
    assert len(result["scored_leads"]) == 1

    lead = result["scored_leads"][0]
    assert lead["lead_score"] > 0
    # Sales-only campaigns must not turn job-board text into a product need.
    assert lead["primary_service"] not in ("FBR_INVOICING", "WMS")
    confirmed = [o for o in lead["service_opportunities"] if o["need_status"] == NeedStatus.CONFIRMED.value]
    assert not confirmed
    assert all(ev["signal_type"] != "JOB_POSTING_SPECIFIC" for ev in result["evidences"])

    assert len(result["decision_makers"]) >= 1
    assert all(dm["source_url"] for dm in result["decision_makers"])

    intel = result["sales_intelligence"][0]
    # No model key in tests, so nothing may be presented as a generated pitch.
    assert intel["grounded_in_evidence"] is False
    assert intel["recommendedOpeningPitch"].startswith("Pitch not generated")
    assert intel["recommendedOpeningPitch"] != "Insufficient evidence to generate pitch"
