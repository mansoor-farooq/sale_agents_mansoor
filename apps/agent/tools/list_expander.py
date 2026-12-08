"""Turn a permitted list page into candidate businesses, each checked on its own site."""

from __future__ import annotations

from models.company import RawCompany
from tools.crawler import CrawlLimits, classify, crawl_site
from tools.identity_matcher import extract_domain, normalize_name
from tools.lead_quality import is_sales_company_candidate
from tools import scraper

MAX_CANDIDATES_FOLLOWED = 15


def _named_on(page: scraper.ScrapedPage, name: str) -> bool:
    """The candidate's own homepage has to carry the name the list gave it."""
    words = normalize_name(name).split()
    haystack = f"{page.title} {page.text[:5000]}".lower()
    return bool(words) and all(word in haystack for word in words)


async def expand_list_pages(
    urls: list[str],
    *,
    limit: int,
    seen_domains: set[str],
    country: str,
    source_code: str,
    reliability: float,
    sales_only: bool = True,
) -> list[RawCompany]:
    found: list[RawCompany] = []
    followed = 0
    for list_url in urls:
        if len(found) >= limit:
            break
        listing = await crawl_site(list_url, limits=CrawlLimits(max_pages=5, max_depth=0, max_seconds=45))
        for page in listing.pages:
            for item in page.list_candidates:
                if len(found) >= limit or followed >= MAX_CANDIDATES_FOLLOWED:
                    return found
                domain = extract_domain(item["url"])
                if not domain or domain in seen_domains:
                    continue
                seen_domains.add(domain)
                followed += 1
                website = f"https://{domain}"
                home = await scraper.scrape_url(website)
                if classify(home) != scraper.OK or not _named_on(home, item["name"]):
                    continue
                company = RawCompany(
                    name=item["name"],
                    normalized_name=normalize_name(item["name"]),
                    domain=domain,
                    website=website,
                    country=country,
                    primary_source=source_code,
                    source_url=home.final_url or website,
                    source_urls=[home.final_url or website, page.final_url or list_url],
                    source_reliability=reliability,
                    raw_data={"found_via_list": page.final_url or list_url, "list_passage": item["passage"]},
                )
                if is_sales_company_candidate(company.model_dump(mode="json"), sales_only=sales_only)[0]:
                    found.append(company)
    return found
