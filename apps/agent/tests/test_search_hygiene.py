import asyncio

from bs4 import BeautifulSoup

from sources.layer_e_search import SearchEngineSource
from tools.page_facts import extract_claims, is_allowed_company_email
from tools.query_builder import QueryBuilder


def test_campaign_search_does_not_send_service_keywords(monkeypatch):
    source = SearchEngineSource()
    seen_queries = []

    async def fake_search(query, **kwargs):
        seen_queries.append(query)
        return []

    monkeypatch.setattr(source, "search", fake_search)
    asyncio.run(source.discover({
        "industry": "FMCG",
        "city": "Karachi",
        "keywords": [
            "FBR Digital Invoicing software",
            "Automated FBR POS/DI API integration",
            "ERP fiscal bridge",
        ],
    }))

    assert seen_queries
    assert all(not any(term.lower() in query.lower() for term in (
        "FBR Digital Invoicing software",
        "Automated FBR POS/DI API integration",
        "ERP fiscal bridge",
    )) for query in seen_queries)
    assert all("Karachi" in query and "FMCG" in query for query in seen_queries)


def test_discovery_queries_can_include_buyer_business_type():
    queries = QueryBuilder().discovery_queries(
        industry="FMCG", business_type=["Manufacturer", "Exporter"], city="Karachi"
    )

    assert queries
    assert all("Manufacturer" in query and "Exporter" in query for query in queries)


def test_search_discovery_rejects_aggregator_and_non_company_domains(monkeypatch):
    source = SearchEngineSource()
    blocked = [
        "panjiva.com", "importgenius.com", "rocketreach.co", "cbinsights.com",
        "investing.com", "latitude.to", "milkiyat.com", "list.com.pk",
        "layboard.in", "tavily.com", "pakistanjobs.pk", "allpakistanjob.com",
    ]

    async def fake_search(query, **kwargs):
        return [
            {"link": f"https://{domain}/", "title": "Directory Results"}
            for domain in blocked
        ] + [{"link": "https://acmefoods.pk/", "title": "Acme Foods"}]

    monkeypatch.setattr(source, "search", fake_search)
    found = asyncio.run(source.discover({"queries": ["buyer query"], "limit": 30, "sales_only": False}))

    assert [item.domain for item in found] == ["acmefoods.pk"]


def test_company_email_claims_reject_telemetry_and_placeholders():
    rejected = [
        "alerts@sentry.io", "alerts@sentry2.net", "hello@company.com",
        "ali@company.pk", "sales@example.com",
    ]
    assert all(not is_allowed_company_email(email) for email in rejected)
    assert is_allowed_company_email("sales@acmefoods.pk")

    soup = BeautifulSoup(
        "<body>" + " ".join(rejected + ["sales@acmefoods.pk"]) + "</body>",
        "html.parser",
    )
    claims = extract_claims(
        "https://acmefoods.pk/", soup, [], soup.get_text(" ", strip=True),
        "2026-12-10T00:00:00+00:00",
    )

    assert [(claim["field"], claim["value"]) for claim in claims if claim["field"] == "email"] == [
        ("email", "sales@acmefoods.pk")
    ]
