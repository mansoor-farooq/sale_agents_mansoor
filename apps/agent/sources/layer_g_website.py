from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.crawler import CrawlResult, crawl_site
from tools.claims import build_page_evidence
from tools.identity_matcher import extract_domain, normalize_phone
from tools.page_facts import missing_fields
from tools.scraper import ROBOTS_DISALLOWED, scrape_url

# Company attributes and raw_data entries a cached crawl must give back unchanged.
_CACHED_FIELDS = (
    "has_website",
    "website_has_ecommerce",
    "has_whatsapp_business",
    "has_facebook_business",
    "has_instagram_business",
    "whatsapp_number",
    "main_email",
    "main_phone",
    "full_address",
    "facebook_url",
    "instagram_url",
    "linkedin_url",
)
_CACHED_RAW = (
    "website_team_snippets",
    "website_emails",
    "website_addresses",
    "website_text_sample",
    "website_system_mentions",
    "website_claims",
    "website_missing_fields",
    "website_crawl",
    "system_gap_matrix",
    "evidence_sources",
    "evidence_claims",
    "evidence_issues",
)


class WebsiteAnalyzerSource(BaseSource):
    """Layer G (Layer 7): Deep website crawl (About, Contact, Team, Tech Stack, E-Commerce, WhatsApp)."""

    code = "LAYER_G_WEBSITE"
    name = "Direct Company Website & Tech Stack Crawler"
    layer = 7
    reliability = 0.90

    KEY_SUBPATHS = (
        "/about", "/about-us", "/contact", "/contact-us", "/team", "/leadership",
        "/blog", "/news", "/press", "/products", "/solutions",
    )

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        return []

    async def enrich(self, company: EnrichedCompany) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        website = company.website or (f"https://{company.domain}" if company.domain else None)
        if not website:
            # Not discovered is not the same as not existing: record it, raise no gap.
            company.raw_data["website_access"] = "NOT_DISCOVERED"
            return company, []

        # Bump the namespace when extraction fields change. Tenant-scoped: one
        # organization's research is not served to another.
        org = str(company.raw_data.get("org_id") or "-")
        company_key = company.id or (company.domain or company.normalized_name or company.name).lower()
        cache_key = f"v5:{org}:{company_key}:{extract_domain(website) or website.lower()}"
        cached = self.cache.get("website_analysis", cache_key)
        if cached:
            for field in _CACHED_FIELDS:
                if cached.get(field) and not getattr(company, field):
                    setattr(company, field, cached[field])
            company.raw_data.update(cached.get("raw", {}))
            if cached.get("tech_stack_signals"):
                company.tech_stack_signals = list(
                    dict.fromkeys([*company.tech_stack_signals, *cached["tech_stack_signals"]])
                )
            return company, [BusinessSignal(**s) for s in cached.get("signals", [])]

        crawl = await crawl_site(
            website,
            fetch=scrape_url,
            guess_paths=self.KEY_SUBPATHS,
            before_fetch=lambda: self.rate_limiter.acquire("website", 25),
        )
        company.raw_data["website_crawl"] = crawl.summary()
        if not crawl.pages:
            # An unread site supports no claim at all, positive or negative.
            company.raw_data.setdefault("failed_layers", []).append(self.code)
            outcomes = {item["outcome"] for item in crawl.not_read}
            company.raw_data["website_access"] = (
                ROBOTS_DISALLOWED if ROBOTS_DISALLOWED in outcomes else "NOT_ACCESSIBLE"
            )
            return company, []
        pages = crawl.pages
        home = pages[0]

        company.has_website = True
        company.website_last_analyzed = datetime.now(timezone.utc)
        all_tech: list[str] = list(company.tech_stack_signals)
        all_emails: list[str] = []
        all_phones: list[str] = []
        all_addresses: list[str] = []
        all_wa: list[str] = []
        team_snippets: list[str] = []
        system_mentions: dict[str, str] = {}
        claims: list[dict[str, str]] = []
        claimed: set[tuple[str, str]] = set()

        for page in pages:
            for claim in page.claims:
                key = (claim["field"], claim["value"].lower())
                if key not in claimed:
                    claimed.add(key)
                    claims.append(claim)
            all_tech.extend(page.tech_stack_signals)
            all_emails.extend(page.emails)
            all_phones.extend(page.phones)
            all_addresses.extend(page.addresses)
            all_wa.extend(page.whatsapp_links)
            for system in page.system_mentions:
                system_mentions.setdefault(system, page.url)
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
            if any(k in page.url.lower() for k in ("/team", "/leadership", "/about", "/management", "/director")):
                snippet_body = (page.clean_markdown or page.text)[:4000]
                team_snippets.append(f"{page.url} :: {snippet_body}")

        company.tech_stack_signals = list(dict.fromkeys(all_tech))
        if system_mentions:
            company.raw_data["website_system_mentions"] = [
                {"system": system, "source_url": url} for system, url in system_mentions.items()
            ]

        if all_emails and not company.main_email:
            company.main_email = all_emails[0]
        if all_phones and not company.main_phone:
            company.main_phone = normalize_phone(all_phones[0]) or all_phones[0]
        if all_addresses and not company.full_address:
            company.full_address = all_addresses[0]
        if all_wa:
            company.has_whatsapp_business = True

        if team_snippets:
            company.raw_data["website_team_snippets"] = team_snippets
        company.raw_data["website_emails"] = list(dict.fromkeys(all_emails))
        company.raw_data["website_addresses"] = list(dict.fromkeys(all_addresses))
        company.raw_data["website_text_sample"] = home.text[:2000]
        company.raw_data["website_claims"] = claims
        company.raw_data["website_missing_fields"] = missing_fields(claims)
        combined_text = " ".join((p.text or "").lower() for p in pages)
        gap_matrix = {
            "has_website": True,
            "has_ssl": website.lower().startswith("https://"),
            "has_ecommerce_checkout": bool(company.website_has_ecommerce),
            "has_whatsapp_channel": bool(company.has_whatsapp_business or all_wa),
            "has_social_presence": bool(company.facebook_url or company.instagram_url or company.linkedin_url),
            "has_erp_or_fbr_mention": bool(system_mentions or "erp" in combined_text or "fbr" in combined_text),
            "has_booking_portal": any(
                k in combined_text for k in ("book appointment", "book online", "schedule demo", "online booking", "order portal")
            ),
            "has_mobile_app": any(
                k in combined_text for k in ("play.google.com", "apps.apple.com", "download our app", "mobile app")
            ),
            "source_url": home.final_url or website,
        }
        missing_systems = []
        if not gap_matrix["has_ecommerce_checkout"]:
            missing_systems.append("ECOMMERCE")
        if not gap_matrix["has_booking_portal"]:
            missing_systems.append("ORDER_BOOKING")
        if not gap_matrix["has_erp_or_fbr_mention"]:
            missing_systems.append("ERP_INTEGRATION")
        if not gap_matrix["has_mobile_app"]:
            missing_systems.append("MOBILE_APP")
        gap_matrix["missing_systems"] = missing_systems
        company.raw_data["system_gap_matrix"] = gap_matrix
        evidence = build_page_evidence(
            pages, org_id=str(company.raw_data.get("org_id") or ""),
            company_id=company_key, company_domain=company.domain or extract_domain(website) or "",
        )
        company.raw_data["evidence_sources"] = evidence["sources"]
        company.raw_data["evidence_claims"] = evidence["claims"]
        company.raw_data["evidence_issues"] = evidence["issues"]

        signals: list[BusinessSignal] = [
            BusinessSignal(
                signal=f"Website analyzed ({home.scrape_method}); tech signals: {', '.join(company.tech_stack_signals) or 'none detected'}",
                signal_type="WEBSITE_ANALYSIS",
                source_url=home.final_url or website,
                source_type=self.code,
                source_layer=self.layer,
                source_reliability=self.reliability,
                raw_text=_provenance_text(claims, crawl),
            )
        ]

        # A partial crawl is not cached, so the next run can pick up what was missed.
        if crawl.complete:
            payload: dict[str, Any] = {field: getattr(company, field) for field in _CACHED_FIELDS}
            payload["raw"] = {k: company.raw_data[k] for k in _CACHED_RAW if k in company.raw_data}
            payload["tech_stack_signals"] = company.tech_stack_signals
            payload["signals"] = [s.model_dump(mode="json") for s in signals]
            self.cache.set("website_analysis", cache_key, payload)
        return company, signals


def _provenance_text(claims: list[dict[str, str]], crawl: CrawlResult) -> str:
    """Stored with the evidence row; not part of any LLM prompt."""
    lines = [
        f"pages read: {len(crawl.pages)}; not read: {len(crawl.not_read)}; unvisited: {crawl.unvisited}"
        + (f"; stopped: {crawl.stopped_because}" if crawl.stopped_because else "")
    ]
    lines += [f"missing: {', '.join(missing_fields(claims))}"] if missing_fields(claims) else []
    lines += [
        f'{c["field"]}={c["value"]} | {c["method"]} | {c["source_url"]} | {c["fetched_at"]} | "{c["passage"][:120]}"'
        for c in claims[:30]
    ]
    lines += [f'not read: {item["url"]} ({item["outcome"]})' for item in crawl.not_read[:15]]
    return "\n".join(lines)
