from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from urllib.parse import urljoin

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.identity_matcher import extract_domain, normalize_phone
from tools.scraper import ScrapedPage, scrape_url


class WebsiteAnalyzerSource(BaseSource):
    """Layer G (Layer 7): Deep website crawl (About, Contact, Team, Tech Stack, E-Commerce, WhatsApp)."""

    code = "LAYER_G_WEBSITE"
    name = "Direct Company Website & Tech Stack Crawler"
    layer = 7
    reliability = 0.90

    KEY_SUBPATHS = ("/about", "/about-us", "/contact", "/contact-us", "/team", "/leadership")

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        return []

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        website = company.website or (f"https://{company.domain}" if company.domain else None)
        if not website:
            company.has_website = False
            return company, [
                BusinessSignal(
                    signal=f"No corporate website discovered for {company.name}",
                    signal_type="WEBSITE_GAP",
                    service="WEBSITE_DEV",
                    source_url=company.source_url,
                    source_type=self.code,
                    source_layer=self.layer,
                    source_reliability=0.75,
                )
            ]

        cache_key = extract_domain(website) or website.lower()
        cached = self.cache.get("website_analysis", cache_key)
        if cached:
            for field in (
                "has_website",
                "website_has_ecommerce",
                "has_whatsapp_business",
                "whatsapp_number",
                "main_email",
                "main_phone",
                "existing_erp",
            ):
                if cached.get(field) is not None:
                    setattr(company, field, cached[field])
            if cached.get("tech_stack_signals"):
                company.tech_stack_signals = list(
                    dict.fromkeys([*company.tech_stack_signals, *cached["tech_stack_signals"]])
                )
            return company, [BusinessSignal(**s) for s in cached.get("signals", [])]

        await self.rate_limiter.acquire("website", 25)
        home = await scrape_url(website)
        if home.error and home.status_code == 0:
            return company, []

        pages: list[ScrapedPage] = [home]
        candidate_suburls = [
            link
            for link in home.links
            if any(sub in link.lower() for sub in self.KEY_SUBPATHS)
        ][:3]
        if not candidate_suburls:
            candidate_suburls = [urljoin(home.final_url or website, sub) for sub in ("/about", "/contact")]

        for sub_url in candidate_suburls[:2]:
            await self.rate_limiter.acquire("website", 25)
            sub_page = await scrape_url(sub_url, use_playwright=False)
            if sub_page.status_code and sub_page.status_code < 400:
                pages.append(sub_page)

        company.has_website = True
        company.website_last_analyzed = datetime.now(timezone.utc)
        all_tech: list[str] = list(company.tech_stack_signals)
        all_emails: list[str] = []
        all_phones: list[str] = []
        all_wa: list[str] = []
        team_snippets: list[str] = []

        for page in pages:
            all_tech.extend(page.tech_stack_signals)
            all_emails.extend(page.emails)
            all_phones.extend(page.phones)
            all_wa.extend(page.whatsapp_links)
            if page.has_ecommerce:
                company.website_has_ecommerce = True
            if "facebook" in page.social_links and not company.facebook_url:
                company.facebook_url = page.social_links["facebook"]
                company.has_facebook_business = True
            if "instagram" in page.social_links and not company.instagram_url:
                company.instagram_url = page.social_links["instagram"]
                company.has_instagram_business = True
            if "linkedin" in page.social_links and not company.linkedin_url:
                company.linkedin_url = page.social_links["linkedin"]
            if any(k in page.url.lower() for k in ("/team", "/leadership", "/about")):
                team_snippets.append(f"{page.url} :: {page.text[:1500]}")

        company.tech_stack_signals = list(dict.fromkeys(all_tech))
        for erp in ("SAP", "Odoo", "Tally ERP", "Oracle"):
            if erp in company.tech_stack_signals and not company.existing_erp:
                company.existing_erp = erp

        if all_emails and not company.main_email:
            company.main_email = all_emails[0]
        if all_phones and not company.main_phone:
            company.main_phone = normalize_phone(all_phones[0]) or all_phones[0]
        if all_wa:
            company.has_whatsapp_business = True

        if team_snippets:
            company.raw_data["website_team_snippets"] = team_snippets
        company.raw_data["website_emails"] = list(dict.fromkeys(all_emails))
        company.raw_data["website_text_sample"] = home.text[:2000]

        signals: list[BusinessSignal] = [
            BusinessSignal(
                signal=f"Website analyzed ({home.scrape_method}); tech signals: {', '.join(company.tech_stack_signals) or 'Basic HTML'}",
                signal_type="WEBSITE_ANALYSIS",
                service="WEBSITE_DEV" if not company.tech_stack_signals else None,
                source_url=home.final_url or website,
                source_type=self.code,
                source_layer=self.layer,
                source_reliability=self.reliability,
                raw_text=home.title[:200],
            )
        ]

        if not company.website_has_ecommerce:
            signals.append(
                BusinessSignal(
                    signal="Corporate website lacks online cart/e-commerce ordering flow",
                    signal_type="WEBSITE_ANALYSIS",
                    service="ECOMMERCE",
                    source_url=home.final_url or website,
                    source_type=self.code,
                    source_layer=self.layer,
                    source_reliability=self.reliability,
                )
            )

        self.cache.set(
            "website_analysis",
            cache_key,
            {
                "has_website": company.has_website,
                "website_has_ecommerce": company.website_has_ecommerce,
                "has_whatsapp_business": company.has_whatsapp_business,
                "whatsapp_number": company.whatsapp_number,
                "main_email": company.main_email,
                "main_phone": company.main_phone,
                "existing_erp": company.existing_erp,
                "tech_stack_signals": company.tech_stack_signals,
                "signals": [s.model_dump(mode="json") for s in signals],
            },
        )
        return company, signals
