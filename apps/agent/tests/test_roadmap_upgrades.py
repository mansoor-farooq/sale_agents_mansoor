from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from agents.a4_opportunity import ServiceOpportunityAgent
from agents.a9_sales_intel import SalesIntelligenceAgent
from models.company import EnrichedCompany
from models.decision_maker import RawDecisionMaker
from sources.layer_g_website import WebsiteAnalyzerSource
from sources.layer_j_osm import OSMOverpassSource
from tools.cache_manager import CacheManager
from tools.crawler import CrawlResult
from tools.lead_quality import is_sales_company_candidate
from tools.offer_sync import sync_offers_from_website
from tools.rate_limiter import RateLimiter
from tools.scraper import parse_html_content


def test_seller_exclusion_blocks_software_houses_and_keeps_buyers():
    seller = {
        "name": "Acme Software House & Web Development Agency",
        "website": "https://acmesoft.pk",
        "domain": "acmesoft.pk",
        "source_url": "https://acmesoft.pk",
        "primary_source": "LAYER_E_SEARCH",
    }
    accepted, reason = is_sales_company_candidate(seller, sales_only=True)
    assert not accepted
    assert reason == "competing_seller_or_agency"

    buyer = {
        "name": "Karachi Surgical & Pharma Distributors",
        "website": "https://karachipharma.pk",
        "domain": "karachipharma.pk",
        "source_url": "https://karachipharma.pk",
        "primary_source": "LAYER_E_SEARCH",
    }
    ok, ok_reason = is_sales_company_candidate(buyer, sales_only=True)
    assert ok
    assert ok_reason is None


def test_osm_discovery_extracts_buyers_and_rejects_sellers():
    cache = MagicMock()
    cache.get.return_value = None
    source = OSMOverpassSource(cache=cache, rate_limiter=RateLimiter())

    nom_resp = MagicMock()
    nom_resp.raise_for_status = MagicMock()
    nom_resp.json.return_value = [{"boundingbox": ["24.75", "25.05", "66.90", "67.20"]}]

    ov_resp = MagicMock()
    ov_resp.raise_for_status = MagicMock()
    ov_resp.json.return_value = {
        "elements": [
            {
                "type": "node",
                "id": 1001,
                "tags": {
                    "name": "Al-Shifa Dental Clinic",
                    "amenity": "clinic",
                    "website": "https://alshifadental.pk",
                    "phone": "+92 21 35800001",
                    "addr:suburb": "Clifton",
                },
            },
            {
                "type": "node",
                "id": 1002,
                "tags": {
                    "name": "Karachi Software House",
                    "office": "it",
                    "website": "https://khi-soft.pk",
                },
            },
        ]
    }

    mock_client = AsyncMock()
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=False)
    mock_client.get = AsyncMock(return_value=nom_resp)
    mock_client.post = AsyncMock(return_value=ov_resp)

    params = {"city": "Karachi", "country": "Pakistan", "industry": "clinic", "limit": 10, "sales_only": True}
    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=mock_client):
        rows = asyncio.run(source.discover(params))

    assert len(rows) == 1
    assert rows[0].name == "Al-Shifa Dental Clinic"
    assert rows[0].primary_source == "LAYER_J_OSM"
    assert rows[0].source_url == "https://www.openstreetmap.org/node/1001"
    assert rows[0].source_reliability == 0.84
    assert len(params["_rejected_candidates"]) == 1
    assert params["_rejected_candidates"][0]["reason"] == "competing_seller_or_agency"


def test_osm_discovery_propagates_http_errors():
    cache = MagicMock()
    cache.get.return_value = None
    source = OSMOverpassSource(cache=cache, rate_limiter=RateLimiter())

    mock_client = AsyncMock()
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=False)
    mock_client.get = AsyncMock(side_effect=httpx.ConnectError("network down"))

    with patch("sources.layer_j_osm.httpx.AsyncClient", return_value=mock_client):
        with pytest.raises(httpx.ConnectError):
            asyncio.run(source.discover({"city": "Lahore", "country": "Pakistan"}))


def test_scraper_clean_markdown_strips_boilerplate():
    html = """
    <html><body>
      <nav><a href="/">Home</a><a href="/login">Login</a></nav>
      <main>
        <h1>Leadership Team</h1>
        <p>Ali Khan - Managing Director</p>
        <ul><li>Custom ERP Implementation</li></ul>
      </main>
      <footer>Copyright 2026 All Rights Reserved</footer>
    </body></html>
    """
    page = parse_html_content("https://example.pk/team", html)
    assert "# Leadership Team" in page.clean_markdown
    assert "Ali Khan - Managing Director" in page.clean_markdown
    assert "- Custom ERP Implementation" in page.clean_markdown
    assert "Copyright 2026" not in page.clean_markdown
    assert "Login" not in page.clean_markdown


def test_website_gap_matrix_and_opportunity_consumption():
    html = "<html><body><h1>Welcome</h1><p>Contact us at +923001234567 for orders.</p></body></html>"
    page = parse_html_content("https://alshifadental.pk/", html)
    crawl = CrawlResult(pages=[page], not_read=[], stopped_because=None, unvisited=0)

    cache = MagicMock()
    cache.get.return_value = None
    src = WebsiteAnalyzerSource(cache=cache, rate_limiter=RateLimiter())
    comp = EnrichedCompany(
        name="Al-Shifa Dental Clinic",
        normalized_name="al shifa dental clinic",
        website="https://alshifadental.pk",
        domain="alshifadental.pk",
        primary_source="LAYER_J_OSM",
        source_url="https://www.openstreetmap.org/node/1001",
    )

    with patch("sources.layer_g_website.crawl_site", AsyncMock(return_value=crawl)):
        enriched, _ = asyncio.run(src.enrich(comp))

    matrix = enriched.raw_data["system_gap_matrix"]
    assert matrix["has_website"] is True
    assert matrix["has_ssl"] is True
    assert matrix["has_ecommerce_checkout"] is False
    assert "ECOMMERCE" in matrix["missing_systems"]

    agent = ServiceOpportunityAgent()
    opp = agent._evaluate_service_for_company(
        {"code": "ECOMMERCE", "name": "E-Commerce", "keywords": ["ecommerce"]},
        enriched.model_dump(mode="json"),
        [],
    )
    assert opp is not None
    assert "WEBSITE_GAP_AUDIT" in opp.supporting_signal_types


def test_a9_80_percent_gate_skips_llm_for_low_score():
    mock_llm = MagicMock()
    mock_llm.generate = AsyncMock()
    agent = SalesIntelligenceAgent(llm=mock_llm)

    state = {
        "enriched_companies": [{"_company_key": "c1", "name": "Test Co"}],
        "scored_leads": [{"_company_key": "c1", "company_id": "c1", "overall_score": 62.0, "metadata": {"_company_key": "c1"}}],
        "evidences_by_company": {"c1": [{"signal": "Test", "source_url": "https://test.pk"}]},
        "decision_makers_by_company": {"c1": []},
        "config": {"require_80_accuracy": True},
    }
    res = asyncio.run(agent._aexecute(state))
    mock_llm.generate.assert_not_called()
    assert "80%" in res["sales_intel_by_company"]["c1"]["recommendedOpeningPitch"]


def test_own_website_offer_sync_and_personal_email_field():
    html = """
    <html><body>
      <h1>Services</h1>
      <h2>Custom ERP Integration</h2>
      <h2>Mobile App Development</h2>
    </body></html>
    """
    page = parse_html_content("https://myhouse.pk/services", html)
    crawl = CrawlResult(pages=[page], not_read=[], stopped_because=None, unvisited=0)

    offers = asyncio.run(sync_offers_from_website("https://myhouse.pk", fetch=AsyncMock()))
    assert offers == []

    with patch("tools.offer_sync.crawl_site", AsyncMock(return_value=crawl)):
        synced = asyncio.run(sync_offers_from_website("https://myhouse.pk"))
    codes = [o["code"] for o in synced]
    assert "CUSTOM_ERP_INTEGRATION" in codes
    assert "MOBILE_APP_DEVELOPMENT" in codes

    dm = RawDecisionMaker(
        full_name="Tariq Mahmood",
        personal_email="tariq.personal@gmail.com",
        source_url="https://myhouse.pk/team",
    )
    assert dm.personal_email == "tariq.personal@gmail.com"


def test_google_places_discovery_and_seller_filter():
    from sources.layer_k_places import GooglePlacesSource

    cache = MagicMock()
    cache.get.return_value = None
    source = GooglePlacesSource(cache=cache, rate_limiter=RateLimiter())

    places_resp = MagicMock()
    places_resp.raise_for_status = MagicMock()
    places_resp.json.return_value = {
        "places": [
            {
                "id": "ChIJ123",
                "displayName": {"text": "Lahore Ortho Clinic"},
                "formattedAddress": "Gulberg III, Lahore",
                "websiteUri": "https://lahoreortho.pk",
                "internationalPhoneNumber": "+92 42 35700001",
                "types": ["hospital", "health"],
            },
            {
                "id": "ChIJ456",
                "displayName": {"text": "Best Digital Marketing Agency"},
                "formattedAddress": "DHA, Lahore",
                "websiteUri": "https://bestdma.pk",
                "types": ["agency"],
            },
        ]
    }

    mock_client = AsyncMock()
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=False)
    mock_client.post = AsyncMock(return_value=places_resp)

    params = {"city": "Lahore", "country": "Pakistan", "industry": "clinic", "limit": 10, "sales_only": True}
    with patch("sources.layer_k_places.settings") as mock_settings, patch(
        "sources.layer_k_places.httpx.AsyncClient", return_value=mock_client
    ):
        mock_settings.GOOGLE_PLACES_API_KEY = "test-places-key"
        rows = asyncio.run(source.discover(params))

    assert len(rows) == 1
    assert rows[0].name == "Lahore Ortho Clinic"
    assert rows[0].primary_source == "LAYER_K_PLACES"
    assert rows[0].source_reliability == 0.88
    assert params["_rejected_candidates"][0]["reason"] == "competing_seller_or_agency"


def test_ai_pre_verify_gate_rejects_seller():
    from tools.lead_quality import ai_pre_verify_buyer

    mock_llm = MagicMock()
    mock_llm.is_configured = True
    mock_llm.generate = AsyncMock(return_value="SELLER")

    cand = {
        "name": "Nexus Tech Labs",
        "domain": "nexustech.pk",
        "source_url": "https://nexustech.pk",
        "primary_source": "LAYER_E_SEARCH",
        "description": "We build custom apps for clients globally.",
    }
    accepted, reason = asyncio.run(ai_pre_verify_buyer(cand, llm=mock_llm, sales_only=True))
    assert not accepted
    assert reason == "ai_pre_verify_rejected_seller"


def test_a5_dm_llm_fallback_and_anti_fabrication():
    from agents.a5_dm_finder import DecisionMakerFinderAgent

    mock_llm = MagicMock()
    mock_llm.is_configured = True
    mock_llm.generate = AsyncMock(
        return_value='[{"full_name": "Sana Tariq", "job_title": "Co-Founder", "linkedin_url": "https://linkedin.com/in/sanatariq", "personal_email": null}, {"full_name": "Invented Person", "job_title": "CEO"}]'
    )
    agent = DecisionMakerFinderAgent(llm=mock_llm)
    state = {
        "enriched_companies": [
            {
                "_company_key": "c1",
                "id": "c1",
                "name": "C1",
                "raw_data": {
                    "website_team_snippets": [
                        "https://c1.pk/team :: Meet Sana Tariq who leads operations at https://linkedin.com/in/sanatariq"
                    ]
                },
            }
        ],
        "opportunities_by_company": {},
        "config": {},
    }
    res = asyncio.run(agent._aexecute(state))
    dms = res["decision_makers_by_company"]["c1"]
    assert len(dms) == 1
    assert dms[0]["full_name"] == "Sana Tariq"
    assert dms[0]["linkedin_url"] == "https://linkedin.com/in/sanatariq"


def test_a7_80_gate_skips_verification_and_a4_social_gap():
    from agents.a7_verification import VerificationAgent

    v_agent = VerificationAgent()
    with patch("agents.a7_verification.verify_email", AsyncMock()) as mock_verify:
        v_res = asyncio.run(
            v_agent._aexecute(
                {
                    "enriched_companies": [
                        {"_company_key": "low", "name": "Low Co", "source_reliability": 0.5, "has_website": False}
                    ],
                    "decision_makers_by_company": {
                        "low": [{"full_name": "Ali", "business_email": "ali@low.pk", "source_url": "https://low.pk"}]
                    },
                    "config": {"require_80_accuracy": True},
                }
            )
        )
    mock_verify.assert_not_called()
    assert v_res["decision_makers_by_company"]["low"][0]["email_status"] == "UNVERIFIED"

    opp_agent = ServiceOpportunityAgent()
    opp = opp_agent._evaluate_service_for_company(
        {"code": "ECOMMERCE", "name": "E-Commerce", "keywords": ["ecommerce"]},
        {
            "name": "Boutique PK",
            "website_has_ecommerce": False,
            "facebook_url": "https://facebook.com/boutiquepk",
            "facebook_data": {"ordering_method": "MANUAL_DM_WHATSAPP"},
        },
        [],
    )
    assert opp is not None
    assert "SOCIAL_GAP_SIGNAL" in opp.supporting_signal_types


def test_tiktok_extraction_personal_email_and_chambers_live():
    from agents.a6_enrichment import ContactEnrichmentAgent
    from sources.layer_c_chambers import ChambersDirectorySource
    from tools.scraper import OK, ScrapedPage

    html = '<a href="https://www.tiktok.com/@lahorebakes">TikTok</a>'
    page = parse_html_content("https://lahorebakes.pk", html)
    assert page.social_links["tiktok"] == "https://www.tiktok.com/@lahorebakes"

    a6 = ContactEnrichmentAgent()
    a6_res = asyncio.run(
        a6._aexecute(
            {
                "enriched_companies": [
                    {
                        "_company_key": "b1",
                        "name": "Lahore Bakes",
                        "domain": "lahorebakes.pk",
                        "raw_data": {"website_emails": ["alinawaz@gmail.com", "alinawaz@lahorebakes.pk"]},
                    }
                ],
                "decision_makers_by_company": {
                    "b1": [{"full_name": "Ali Nawaz", "source_url": "https://lahorebakes.pk/team"}]
                },
            }
        )
    )
    dm = a6_res["decision_makers_by_company"]["b1"][0]
    assert dm["business_email"] == "alinawaz@lahorebakes.pk"
    assert dm["personal_email"] == "alinawaz@gmail.com"

    cache = MagicMock()
    cache.get.return_value = None
    chambers = ChambersDirectorySource(cache=cache, rate_limiter=RateLimiter())
    fake_page = ScrapedPage(
        url="https://www.kcci.com.pk/members-directory",
        final_url="https://www.kcci.com.pk/members-directory",
        outcome=OK,
        list_candidates=[{"name": "Sindh Textile Mills", "website": "https://sindhtextile.pk", "phone": "+922132500000"}],
    )
    with patch("sources.layer_c_chambers.scrape_url", AsyncMock(return_value=fake_page)):
        rows = asyncio.run(chambers.discover({"city": "Karachi", "chamber_urls": ["https://www.kcci.com.pk/members-directory"]}))
    assert len(rows) == 1
    assert rows[0].name == "Sindh Textile Mills"
    assert rows[0].primary_source == "LAYER_C_CHAMBERS"
