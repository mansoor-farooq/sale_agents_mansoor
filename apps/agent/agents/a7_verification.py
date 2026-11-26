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
        verification_results: list[dict[str, Any]] = []
        verified_dms_flat: list[dict[str, Any]] = []

        for key, dms in dm_by_company.items():
            updated: list[dict[str, Any]] = []
            for dm in dms:
                item = dict(dm)
                email = (item.get("business_email") or "").strip()
                if email:
                    vres = await verify_email(email, cache=self.cache, rate_limiter=self.rate_limiter)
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

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "emails_checked": len(verification_results),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "decision_makers_by_company": dm_by_company,
            "decision_makers": verified_dms_flat,
            "verification_results": verification_results,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
