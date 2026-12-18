from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any

from agents.base import BaseAgent
from models.enums import AgentStage, JobStatus, PhoneSource

_FREE_EMAIL_DOMAINS = frozenset({"gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com"})


def email_belongs_to(full_name: str | None, email: str | None) -> bool:
    """True only when the mailbox name is built from this person's first AND last name.

    A fragment is not enough: "khalid@" does not belong to "Ali Khan", and a bare
    "ali@" could be any Ali in the company.
    """
    words = re.findall(r"[^\W\d_]+", (full_name or "").lower())
    if len(words) < 2 or "@" not in (email or ""):
        return False
    first, last = words[0], words[-1]
    mailbox = re.sub(r"[._\-]|\d+$", "", email.split("@", 1)[0].lower())
    return mailbox in {first + last, last + first, first[0] + last, first + last[0]}


class ContactEnrichmentAgent(BaseAgent):
    """A6: Enriches DM business email/phone ONLY from observed domain/public sources with source_url (Rules 1 & 7)."""

    name = "enrichment"
    stage = AgentStage.CONTACT_ENRICHMENT

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        companies = {
            (c.get("_company_key") or (c.get("domain") or c.get("name", "")).lower()): c
            for c in (state.get("enriched_companies") or [])
        }
        dm_by_company = dict(state.get("decision_makers_by_company") or {})
        enriched_dms_flat: list[dict[str, Any]] = []

        for key, dms in dm_by_company.items():
            comp = companies.get(key, {})
            raw_data = comp.get("raw_data") or {}
            observed_emails: list[str] = list(raw_data.get("website_emails") or [])
            if comp.get("main_email") and comp["main_email"] not in observed_emails:
                observed_emails.append(comp["main_email"])

            updated_list: list[dict[str, Any]] = []
            for dm in dms:
                item = dict(dm)
                if not (item.get("source_url") or "").strip():
                    continue

                if item.get("is_fallback_route") and not item.get("full_name"):
                    # The company's own route may carry the company's contacts.
                    if not item.get("business_email") and observed_emails:
                        item["business_email"] = observed_emails[0]
                    if not item.get("work_phone") and comp.get("main_phone"):
                        item["work_phone"] = comp["main_phone"]
                        if item.get("phone_source") in (None, PhoneSource.UNVERIFIED.value):
                            item["phone_source"] = PhoneSource.PUBLICLY_LISTED.value
                    if not item.get("whatsapp_business") and comp.get("whatsapp_number"):
                        item["whatsapp_business"] = comp["whatsapp_number"]
                elif item.get("full_name") and not item.get("business_email"):
                    # A named person gets only an address that is evidently theirs. The
                    # switchboard and company WhatsApp stay on the company record.
                    matched_work = next(
                        (
                            em for em in observed_emails
                            if "@" in em and em.split("@", 1)[1].lower() not in _FREE_EMAIL_DOMAINS
                            and email_belongs_to(item.get("full_name"), em)
                        ),
                        None,
                    )
                    if matched_work:
                        item["business_email"] = matched_work
                if not item.get("personal_email") and not item.get("is_fallback_route"):
                    matched_personal = next(
                        (
                            em for em in observed_emails
                            if "@" in em and em.split("@", 1)[1].lower() in _FREE_EMAIL_DOMAINS
                            and email_belongs_to(item.get("full_name"), em)
                        ),
                        None,
                    )
                    if matched_personal:
                        item["personal_email"] = matched_personal

                updated_list.append(item)
                enriched_dms_flat.append(item)

            dm_by_company[key] = updated_list

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "enriched_contacts": len(enriched_dms_flat),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "decision_makers_by_company": dm_by_company,
            "enriched_contacts": enriched_dms_flat,
            "decision_makers": enriched_dms_flat,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
