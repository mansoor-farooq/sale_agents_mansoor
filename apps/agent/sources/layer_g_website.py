from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from config import is_feature_enabled
from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource
from tools.crawler import CrawlResult, crawl_site, excluded_path
from tools.claims import build_page_evidence, extract_grounded_llm_claims
from tools.identity_matcher import extract_domain, normalize_phone
from tools.page_facts import (
    extract_contact_evidence,
    is_allowed_company_email,
    is_disallowed_company_domain,
    merge_contact_evidence,
    missing_fields,
)
from tools.scraper import ROBOTS_DISALLOWED, scrape_url

# Company attributes and raw_data entries a cached crawl must give back unchanged.
_CACHED_FIELDS = (
    "has_website",
    "website_has_ecommerce",
    "has_whatsapp_business",
    "has_facebook_business",
    "has_instagram_business",
    "has_tiktok_business",
    "whatsapp_number",
    "main_email",
    "main_phone",
    "full_address",
    "facebook_url",
    "instagram_url",
    "tiktok_url",
    "linkedin_url",
)
_CACHED_RAW = (
    "website_team_snippets",
    "website_contacts",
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
    CACHE_VERSION = "v9"

    KEY_SUBPATHS = (
        "/about", "/about-us", "/contact", "/contact-us", "/team", "/leadership",
        "/blog", "/news", "/press", "/products", "/solutions",
    )
    COMPANY_FIT_SUBPATHS = ("/about", "/about-us", "/company", "/products", "/services", "/solutions")
    CONTACT_PATHS = ("contact", "team", "leadership", "management", "director", "board", "people", "staff", "executive")
    OFFICIAL_CONTACT_PATHS = ("/sitemap.xml", "/contact", "/about", "/team")

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        return []

    async def enrich(
        self,
        company: EnrichedCompany,
        *,
        contact_extraction: bool = True,
        allow_llm: bool = False,
    ) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        website = company.website or (f"https://{company.domain}" if company.domain else None)
        if not website:
            # Not discovered is not the same as not existing: record it, raise no gap.
            company.raw_data["website_access"] = "NOT_DISCOVERED"
            return company, []
        if is_disallowed_company_domain(extract_domain(website) or website) or is_disallowed_company_domain(company.domain):
            company.raw_data["website_access"] = "BLOCKED_NON_COMPANY_DOMAIN"
            return company, []
        if company.main_email and not is_allowed_company_email(company.main_email):
            company.main_email = None

        if not contact_extraction:
            parsed = urlsplit(website if "://" in website else f"https://{website}")
            if excluded_path(website, self.CONTACT_PATHS):
                website = urlunsplit((parsed.scheme, parsed.netloc, "/", "", ""))

        # Bump the namespace when extraction fields change. Tenant-scoped: one
        # organization's research is not served to another.
        org = str(company.raw_data.get("org_id") or "-")
        company_key = company.id or (company.domain or company.normalized_name or company.name).lower()
        crawl_mode = "contacts" if contact_extraction else "company_fit"
        cache_key = f"{self.CACHE_VERSION}:{crawl_mode}:{org}:{company_key}:{extract_domain(website) or website.lower()}"
        cached = None if allow_llm else self.cache.get("website_analysis", cache_key)
        if cached:
            for field in _CACHED_FIELDS:
                if field == "main_email" and cached.get(field) and not is_allowed_company_email(cached[field]):
                    continue
                if cached.get(field) and not getattr(company, field):
                    setattr(company, field, cached[field])
            cached_raw = dict(cached.get("raw", {}))
            if "website_emails" in cached_raw:
                cached_raw["website_emails"] = [
                    email for email in cached_raw["website_emails"] if is_allowed_company_email(email)
                ]
            company.raw_data.update(cached_raw)
            if cached.get("tech_stack_signals"):
                company.tech_stack_signals = list(
                    dict.fromkeys([*company.tech_stack_signals, *cached["tech_stack_signals"]])
                )
            return company, [BusinessSignal(**s) for s in cached.get("signals", [])]

        async def fetch_fit(url, **kwargs):
            return await scrape_url(url, **kwargs, excluded_paths=self.CONTACT_PATHS)

        l3_enabled = is_feature_enabled("EXTRACT_L3_CRAWL_V2")
        l3_markers = (
            "contact", "contact-us", "get-in-touch", "reach-us", "about", "about-us",
            "company", "our-story", "profile", "team", "our-team", "leadership",
            "management", "directors", "board", "people", "staff", "locations",
            "branches", "offices", "distributors", "dealers", "where-to-buy",
            "careers", ".aspx",
        )
        crawl = await crawl_site(
            website,
            fetch=scrape_url if contact_extraction else fetch_fit,
            guess_paths=(
                (self.OFFICIAL_CONTACT_PATHS if l3_enabled else ())
                if contact_extraction
                else self.COMPANY_FIT_SUBPATHS
            ),
            excluded_paths=() if contact_extraction else self.CONTACT_PATHS,
            before_fetch=lambda: self.rate_limiter.acquire("website", 25),
            official_paths=self.OFFICIAL_CONTACT_PATHS if contact_extraction else (),
            official_path_markers=(
                (l3_markers if l3_enabled else ("contact", "about", "team"))
                if contact_extraction
                else ()
            ),
            strict_start_host=contact_extraction,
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
        contact_observations: list[dict[str, str]] = []
        team_snippets: list[str] = []
        system_mentions: dict[str, str] = {}
        claims: list[dict[str, str]] = []
        claimed: set[tuple[str, str]] = set()

        for page in pages:
            for claim in page.claims:
                passage = str(claim.get("excerpt") or claim.get("passage") or "").strip()
                if (not str(claim.get("field") or "").strip()
                        or not str(claim.get("value") or "").strip()
                        or not passage
                        or (passage not in (page.text or "") and passage not in (page.raw_html or ""))):
                    issues = company.raw_data.setdefault("website_claim_issues", [])
                    issues.append({
                        "field": str(claim.get("field") or ""),
                        "source_url": page.final_url or page.url,
                        "reason": "Claim excerpt is empty or absent from fetched page",
                    })
                    continue
                if not contact_extraction and claim.get("field") in {"email", "phone", "whatsapp"}:
                    continue
                key = (claim["field"], claim["value"].lower())
                if key not in claimed:
                    claimed.add(key)
                    claims.append(claim)
            all_tech.extend(page.tech_stack_signals)
            if contact_extraction:
                observed_at = getattr(page, "observed_at", None) or next(
                    (claim.get("fetched_at") for claim in page.claims if claim.get("fetched_at")), None
                )
                contact_observations.extend(
                    extract_contact_evidence(
                        url=page.final_url or page.url,
                        raw_html=page.raw_html,
                        text=page.text,
                        observed_at=observed_at,
                    )
                )
                all_wa.extend(page.whatsapp_links)
            all_addresses.extend(page.addresses)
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
            if "tiktok" in page.social_links and not company.tiktok_url:
                company.tiktok_url = page.social_links["tiktok"]
                company.has_tiktok_business = True
            if contact_extraction and any(k in page.url.lower() for k in ("/team", "/leadership", "/about", "/management", "/director")):
                snippet_body = (page.clean_markdown or page.text)[:4000]
                team_snippets.append(f"{page.url} :: {snippet_body}")

        company.tech_stack_signals = list(dict.fromkeys(all_tech))
        merged_contacts = merge_contact_evidence(contact_observations) if contact_extraction else []
        if contact_extraction:
            company.raw_data["website_contacts"] = merged_contacts
            all_emails = list(dict.fromkeys(contact["value"] for contact in merged_contacts if contact["field"] == "email"))
            all_phones = list(dict.fromkeys(contact["value"] for contact in merged_contacts if contact["field"] == "phone"))
            # Contact claims retain the verbatim excerpt and retrieval timestamp
            # for each page that observed the deduplicated value.
            claims = [claim for claim in claims if claim.get("field") not in {"email", "phone"}]
            for contact in merged_contacts:
                if contact["field"] not in {"email", "phone"}:
                    continue
                for excerpt in contact["excerpts"]:
                    claims.append(
                        {
                            "field": contact["field"],
                            "value": contact["value"],
                            "source_url": excerpt["source_url"],
                            "passage": excerpt["excerpt"],
                            "excerpt": excerpt["excerpt"],
                            "fetched_at": excerpt["observed_at"],
                            "observed_at": excerpt["observed_at"],
                            "method": excerpt["method"],
                        }
                    )
        if system_mentions:
            company.raw_data["website_system_mentions"] = [
                {"system": system, "source_url": url} for system, url in system_mentions.items()
            ]

        l5_enabled = is_feature_enabled("EXTRACT_L5_PATTERNS")
        if l5_enabled:
            all_addresses = _drop_prefix_fragments(all_addresses)
        if contact_extraction and all_emails and not company.main_email:
            company.main_email = all_emails[0]
        if contact_extraction and all_phones and not company.main_phone:
            if l5_enabled:
                def _phone_rank(claim: dict[str, Any]) -> tuple[int, int]:
                    method = str(claim.get("method") or "")
                    url_l = str(claim.get("source_url") or "").lower()
                    if method == "tel_link":
                        m_rank = 0
                    elif method == "json_ld":
                        m_rank = 1
                    else:
                        m_rank = 2
                    u_rank = 0 if any(k in url_l for k in ("contact", "reach", "get-in-touch")) else 1
                    return (m_rank, u_rank)

                phone_claims = [c for c in claims if c.get("field") == "phone" and c.get("value")]
                if phone_claims:
                    best_phone = min(phone_claims, key=_phone_rank)["value"]
                    company.main_phone = normalize_phone(best_phone) or best_phone
                else:
                    company.main_phone = normalize_phone(all_phones[0]) or all_phones[0]
            else:
                company.main_phone = normalize_phone(all_phones[0]) or all_phones[0]
        if all_addresses and not company.full_address:
            company.full_address = all_addresses[0]
        if contact_extraction:
            if l5_enabled:
                wa_claims = [c for c in claims if c.get("field") == "whatsapp" and c.get("value")]
                if wa_claims and not company.whatsapp_number:
                    company.whatsapp_number = normalize_phone(wa_claims[0]["value"]) or wa_claims[0]["value"]
                company.has_whatsapp_business = bool(company.whatsapp_number)
            elif all_wa:
                company.has_whatsapp_business = True

        if l5_enabled and claims:
            for field_name in ("phone", "email", "whatsapp"):
                field_claims = [c for c in claims if c.get("field") == field_name and c.get("value")]
                distinct_vals = {
                    (normalize_phone(c["value"]) or c["value"].strip().lower())
                    if field_name in {"phone", "whatsapp"}
                    else c["value"].strip().lower()
                    for c in field_claims
                }
                if len(distinct_vals) > 1:
                    for c in field_claims:
                        c["conflict"] = True

        if contact_extraction and team_snippets:
            company.raw_data["website_team_snippets"] = team_snippets
        if contact_extraction:
            company.raw_data["website_emails"] = list(dict.fromkeys(all_emails))
        company.raw_data["website_addresses"] = list(dict.fromkeys(all_addresses))
        if contact_extraction:
            company.raw_data["website_text_sample"] = home.text[:2000]
        company.raw_data["website_claims"] = claims
        company.raw_data["website_missing_fields"] = missing_fields(claims)
        pages_read_urls = [p.final_url or p.url for p in pages if getattr(p, "outcome", "OK") == "OK"]
        not_read_items = list(getattr(crawl, "not_read", []) or [])
        has_read = len(pages_read_urls) > 0

        def _field_status(has_val: bool, enabled: bool = True) -> str:
            if has_val:
                return "OK"
            if not enabled or not has_read:
                return "NOT_CRAWLED"
            return "NOT_FOUND"

        company.raw_data["extraction_report"] = {
            "pages_read": pages_read_urls,
            "pages_not_read": not_read_items,
            "fields": {
                "email": {"status": _field_status(bool(all_emails), contact_extraction)},
                "phone": {"status": _field_status(bool(all_phones), contact_extraction)},
                "whatsapp": {"status": _field_status(bool(company.whatsapp_number or all_wa), contact_extraction)},
                "address": {"status": _field_status(bool(all_addresses), True)},
                "team": {"status": _field_status(bool(team_snippets), contact_extraction)},
            },
        }
        combined_text = " ".join((p.text or "").lower() for p in pages)
        gap_matrix = {
            "has_website": True,
            "has_ssl": website.lower().startswith("https://"),
            "has_ecommerce_checkout": bool(company.website_has_ecommerce),
            "has_whatsapp_channel": bool(company.has_whatsapp_business or all_wa),
            "has_social_presence": bool(company.facebook_url or company.instagram_url or company.linkedin_url or company.tiktok_url),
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
        if not getattr(crawl, "not_read", None):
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
            excluded_fields={"email", "phone"} if not contact_extraction else None,
        )
        required = {"company.entity_type", "company.city", "company.industry", "company.business_type", "company.operation"}
        verified_fields = {c["field"] for c in evidence["claims"] if c["status"] == "VERIFIED"}
        if allow_llm and not required.issubset(verified_fields):
            from tools.llm import LLMClient
            llm = LLMClient()
            if llm.is_configured:
                for page in pages:
                    extra = await extract_grounded_llm_claims(
                        page, org_id=org, company_id=company_key,
                        company_domain=company.domain or extract_domain(website) or "",
                        company_name=company.name, llm=llm, allow_llm=True,
                    )
                    for key in ("sources", "claims", "issues", "transient_sources"):
                        evidence[key].extend(extra[key])
        company.raw_data["evidence_sources"] = evidence["sources"]
        company.raw_data["evidence_claims"] = evidence["claims"]
        company.raw_data["evidence_issues"] = evidence["issues"]
        company._transient_source_documents = evidence.get("transient_sources", [])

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
        if crawl.complete and not allow_llm:
            payload_fields = _CACHED_FIELDS if contact_extraction else tuple(
                field for field in _CACHED_FIELDS if field not in {"main_email", "main_phone", "whatsapp_number", "has_whatsapp_business"}
            )
            payload: dict[str, Any] = {field: getattr(company, field) for field in payload_fields}
            raw_fields = _CACHED_RAW if contact_extraction else tuple(
                key for key in _CACHED_RAW if key not in {"website_team_snippets", "website_contacts", "website_emails", "website_text_sample"}
            )
            payload["raw"] = {k: company.raw_data[k] for k in raw_fields if k in company.raw_data}
            payload["tech_stack_signals"] = company.tech_stack_signals
            payload["signals"] = [s.model_dump(mode="json") for s in signals]
            self.cache.set("website_analysis", cache_key, payload)
        return company, signals


def _drop_prefix_fragments(addresses: list[str]) -> list[str]:
    """Remove street-only fragments (e.g. JSON-LD streetAddress) that are just the start of
    a fuller address seen on the same site, so the full address is never shadowed.

    Order of the remaining addresses is preserved; nothing is invented or merged.
    """
    unique = list(dict.fromkeys(addresses))
    kept: list[str] = []
    for addr in unique:
        key = addr.strip().casefold().rstrip(",. ")
        is_fragment = any(
            other is not addr
            and len(other) > len(addr)
            and other.strip().casefold().startswith(key + ",")
            for other in unique
        )
        if not is_fragment:
            kept.append(addr)
    return kept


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
