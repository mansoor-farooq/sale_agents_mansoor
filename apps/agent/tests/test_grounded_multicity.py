import asyncio
import json
from datetime import datetime, timezone
from unittest.mock import AsyncMock

from tools.claims import ClaimProposal, SourceDocument, build_page_evidence, extract_grounded_llm_claims, validate_claim
from tools.eligibility import IcpPolicy, evaluate_eligibility
from tools.page_facts import extract_claims
from tools.scraper import ScrapedPage, parse_html_content


def _claim(field, value):
    now = datetime.now(timezone.utc)
    source = SourceDocument.from_text(org_id="org", company_id="example.test", url="https://example.test/", text=value, retrieved_at=now)
    proposal = ClaimProposal(org_id="org", company_id="example.test", subject_id="example.test", subject_type="COMPANY", field=field, value=value, source_document_id=source.id, excerpt=value)
    return validate_claim(proposal, source, company_domain="example.test", now=now)


def test_hq_and_multiple_operating_cities_match_without_conflict():
    result = evaluate_eligibility(org_id="org", company_id="example.test", claims=[
        _claim("company.city", "Karachi"), _claim("company.operating_city", "Lahore"),
        _claim("company.operating_city", "Islamabad")],
        policy=IcpPolicy(confirmed=True, cities=["Lahore"]), exclusion_checked=True)
    rules = {r.rule_id: r for r in result.rules}
    assert rules["E3"].result == "PASS"
    assert rules["E8"].result == "PASS"
    assert len(rules["E3"].claim_ids) == 1


def test_real_html_meta_attribute_order_is_verified():
    page = parse_html_content("https://example.test/", '<html><head><meta property="og:site_name" content="Tapal Tea"></head><body>Welcome</body></html>')
    result = build_page_evidence([page], org_id="org", company_id="example.test", company_domain="example.test")
    claim = next(c for c in result["claims"] if c["field"] == "company.name")
    assert claim["status"] == "VERIFIED"
    assert claim["excerpt"] in page.raw_html


def test_mocked_llm_requires_quote_and_deterministic_attribution():
    class Fake:
        is_configured = True
        agenerate = AsyncMock(return_value=json.dumps([
            {"field": "business_type", "value": "manufacturer", "exact_verbatim_quote": "Our company is a manufacturer of FMCG beverages."},
            {"field": "business_type", "value": "manufacturer", "exact_verbatim_quote": "Our company manufactures beverages."},
            {"field": "business_type", "value": "manufacturer", "exact_verbatim_quote": "Our company is a customer of a manufacturer."},
        ]))
    text = "Our company is a manufacturer of FMCG beverages. Our company is a customer of a manufacturer."
    page = ScrapedPage(url="https://example.test/", final_url="https://example.test/", text=text,
        claims=[{"fetched_at": datetime.now(timezone.utc).isoformat()}])
    result = asyncio.run(extract_grounded_llm_claims(page, org_id="org", company_id="example.test", company_domain="example.test", company_name="Example", llm=Fake(), allow_llm=True))
    assert len(result["claims"]) == 1
    assert result["claims"][0]["status"] == "VERIFIED"
    assert len(result["issues"]) == 2


def test_preview_deduplicates_contacts_and_retains_sources(monkeypatch):
    import main
    import tools.crawler
    from tools.crawler import CrawlResult
    claims = [{"field": "email", "value": "INFO@example.test", "source_url": "https://example.test/"},
              {"field": "email", "value": "info@example.test", "source_url": "https://example.test/about"}]
    async def crawl(*args, **kwargs):
        return CrawlResult(pages=[ScrapedPage(url="https://example.test/", claims=claims)])
    monkeypatch.setattr(tools.crawler, "crawl_site", crawl)
    result = asyncio.run(main.preview_website(main.WebsitePreviewRequest(url="https://example.test/")))
    assert len(result["contacts"]) == 1
    assert result["contacts"][0]["source_urls"] == ["https://example.test/", "https://example.test/about"]
