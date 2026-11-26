from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from agents.base import BaseAgent
from models.enums import AgentStage, JobStatus, PhoneSource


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

                # Match observed email to DM name if email is missing
                if not item.get("business_email") and observed_emails:
                    full_name = (item.get("full_name") or "").lower()
                    parts = [p for p in full_name.split() if len(p) > 2]
                    matched = next(
                        (em for em in observed_emails if parts and any(p in em.lower() for p in parts)),
                        None,
                    )
                    if matched:
                        item["business_email"] = matched
                    elif item.get("is_fallback_route"):
                        item["business_email"] = observed_emails[0]

                if not item.get("work_phone") and comp.get("main_phone"):
                    item["work_phone"] = comp["main_phone"]
                    if item.get("phone_source") in (None, PhoneSource.UNVERIFIED.value):
                        item["phone_source"] = PhoneSource.PUBLICLY_LISTED.value

                if not item.get("whatsapp_business") and comp.get("whatsapp_number"):
                    item["whatsapp_business"] = comp["whatsapp_number"]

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
