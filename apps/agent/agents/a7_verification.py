from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from agents.base import BaseAgent
from models.enums import AgentStage, EmailStatus, JobStatus, PhoneSource
from tools.cache_manager import CacheManager
from tools.email_verify import verify_email
from tools.rate_limiter import RateLimiter


class VerificationAgent(BaseAgent):
    """A7: Verifies business emails (ZeroBounce or honest MX fallback) and tags PhoneSource."""

    name = "verification"
    stage = AgentStage.VERIFICATION

    def __init__(
        self,
        cache: CacheManager | None = None,
        rate_limiter: RateLimiter | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(**kwargs)
        self.cache = cache or CacheManager()
        self.rate_limiter = rate_limiter or RateLimiter()

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        dm_by_company = dict(state.get("decision_makers_by_company") or {})
        companies = {
            (c.get("_company_key") or (c.get("domain") or c.get("name", "")).lower()): c
            for c in (state.get("enriched_companies") or [])
        }
        config = dict(state.get("config") or {})
        free_only = bool(config.get("free_only"))
        require_80 = bool(config.get("require_80_accuracy") or config.get("require80Accuracy"))
        verification_results: list[dict[str, Any]] = []
        company_email_verifications: list[dict[str, Any]] = []
        verified_dms_flat: list[dict[str, Any]] = []

        for key, dms in dm_by_company.items():
            comp = companies.get(key, {})
            comp_rel = float(comp.get("source_reliability") or 0.0)
            below_gate = require_80 and comp_rel < 0.80 and not comp.get("has_website")
            updated: list[dict[str, Any]] = []
            for dm in dms:
                item = dict(dm)
                email = (item.get("business_email") or "").strip()
                if email and not below_gate:
                    vres = await verify_email(
                        email,
                        cache=self.cache,
                        rate_limiter=self.rate_limiter,
                        allow_paid=not free_only,
                    )
                    item["email_status"] = vres["status"]
                    item["email_verified_at"] = vres["checked_at"]
                    verification_results.append(vres)
                else:
                    item["email_status"] = EmailStatus.UNVERIFIED.value

                if item.get("work_phone") or item.get("business_mobile") or item.get("whatsapp_business"):
                    if item.get("source_type") == "LAYER_I_B2B":
                        item["phone_source"] = PhoneSource.B2B_PROVIDER.value
                    elif item.get("source_type") in ("LAYER_G_WEBSITE", "LAYER_C_CHAMBERS", "LAYER_F_SOCIAL"):
                        item["phone_source"] = PhoneSource.PUBLICLY_LISTED.value
                    else:
                        item["phone_source"] = item.get("phone_source") or PhoneSource.UNVERIFIED.value
                else:
                    item["phone_source"] = PhoneSource.UNVERIFIED.value

                updated.append(item)
                verified_dms_flat.append(item)

            dm_by_company[key] = updated

        # A named DM may not own the company's switchboard mailbox. Verify
        # unique, first-party website email routes separately so free MX
        # evidence is still available without attaching it to an unrelated
        # person. Contacts without provenance are intentionally skipped.
        verified_emails = {
            str(item.get("email") or "").strip().casefold()
            for item in verification_results
            if item.get("email")
        }
        for key, comp in companies.items():
            raw_data = comp.get("raw_data") or {}
            contacts = raw_data.get("website_contacts") or []
            for contact in contacts:
                if not isinstance(contact, dict) or contact.get("field") != "email":
                    continue
                email = str(contact.get("value") or "").strip()
                source_url = str(contact.get("source_url") or "").strip()
                excerpts = contact.get("excerpts")
                if not email or not source_url or not isinstance(excerpts, list) or not excerpts:
                    continue
                email_key = email.casefold()
                if email_key in verified_emails:
                    continue
                vres = await verify_email(
                    email,
                    cache=self.cache,
                    rate_limiter=self.rate_limiter,
                    allow_paid=not free_only,
                )
                enriched_result = {
                    **vres,
                    "contact_type": "company",
                    "company_key": key,
                    "source_url": source_url,
                    "excerpts": excerpts,
                }
                verification_results.append(enriched_result)
                company_email_verifications.append(enriched_result)
                verified_emails.add(email_key)

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "emails_checked": len(verification_results),
            "company_emails_checked": len(company_email_verifications),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "decision_makers_by_company": dm_by_company,
            "decision_makers": verified_dms_flat,
            "verification_results": verification_results,
            "company_email_verifications": company_email_verifications,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
