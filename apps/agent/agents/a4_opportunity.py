from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any

from agents.base import BaseAgent
from models.enums import AgentStage, JobStatus, NeedStatus
from models.lead import ServiceOpportunity
from tools.llm import LLMClient

_NEGATION_RE = re.compile(
    r"\b(?:no|not|never|without|none|zero|don't|do\s+not|does\s+not|doesn't|did\s+not|didn't)\b",
    re.IGNORECASE,
)
_CLAIM_FIELDS_FOR_FIT = frozenset({"company.operation", "company.industry", "company.product"})


def _has_affirmative_keyword(haystack: str, keyword: str) -> bool:
    """Return True only when `keyword` appears in `haystack` without an immediate negation cue."""
    if not keyword:
        return False
    lowered = haystack.lower()
    needle = keyword.lower()
    start = 0
    while True:
        idx = lowered.find(needle, start)
        if idx < 0:
            return False
        window = lowered[max(0, idx - 40) : idx]
        # Only check negation within the same clause (after the last sentence/clause boundary).
        clause_prefix = re.split(r"[.;!?\n]", window)[-1]
        if not _NEGATION_RE.search(clause_prefix):
            return True
        start = idx + len(needle)

DIRECT_CONFIRMED_SIGNAL_TYPES = frozenset(
    {
        "TENDER_RFP",
        "JOB_POSTING_SPECIFIC",
        "DIRECT_STATEMENT",
        "NEWS_ANNOUNCEMENT",
        "DIRECT_CONVERSATION",
    }
)

# Neutral "we looked" records. Their wording must not match service keywords.
NEUTRAL_SIGNAL_TYPES = frozenset({"WEBSITE_ANALYSIS", "DIRECTORY_LISTING"})

DEFAULT_SERVICE_CATALOG: list[dict[str, Any]] = [
    {
        "code": "FBR_INVOICING",
        "name": "FBR Digital Invoicing & Tax Compliance",
        "keywords": ["fbr", "sales tax", "invoicing", "tax", "atl", "tally", "erp"],
    },
    {
        "code": "ECOMMERCE",
        "name": "B2B & D2C E-Commerce Platform",
        "keywords": ["ecommerce", "e-commerce", "manual ordering", "dm", "whatsapp", "shop", "catalog"],
    },
    {
        "code": "WMS",
        "name": "Warehouse Management System (WMS)",
        "keywords": ["warehouse", "inventory", "depot", "cold chain", "batch", "supply chain"],
    },
    {
        "code": "ORDER_BOOKING",
        "name": "Field Sales & Order Booking App",
        "keywords": ["order booker", "field sales", "distributor", "dealer", "territory sales"],
    },
    {
        "code": "ERP_INTEGRATION",
        "name": "ERP Implementation & Integration",
        "keywords": ["erp", "sap", "odoo", "oracle", "tally", "integration"],
    },
    {
        "code": "WEBSITE_DEV",
        "name": "Corporate Web Platform & Lead Portal",
        "keywords": ["website", "no corporate website", "legacy", "portal", "web"],
    },
    {
        "code": "MOBILE_APP",
        "name": "Enterprise & Customer Mobile Applications",
        "keywords": ["mobile", "flutter", "android", "ios", "app"],
    },
    {
        "code": "CLOUD_INFRA",
        "name": "Cloud Migration, DevOps & Security",
        "keywords": ["cloud", "aws", "azure", "devops", "server"],
    },
    {
        "code": "CUSTOM_SOFTWARE",
        "name": "Bespoke Enterprise Software & AI Automation",
        "keywords": ["software", "automation", "workflow", "portal", "custom"],
    },
]


def enforce_need_status(proposed_status: NeedStatus, signal_types: list[str]) -> NeedStatus:
    """Rule 2: CONFIRMED allowed ONLY for direct-evidence signal types."""
    has_direct = any(st in DIRECT_CONFIRMED_SIGNAL_TYPES for st in signal_types)
    if proposed_status == NeedStatus.CONFIRMED and not has_direct:
        return NeedStatus.PROBABLE if signal_types else NeedStatus.POSSIBLE
    if has_direct:
        return NeedStatus.CONFIRMED
    return proposed_status


class ServiceOpportunityAgent(BaseAgent):
    """A4: Evaluates ALL active ServiceConfigs (Rule 6), enforces Rule 2 NeedStatus & Rule 8 evidence-only reasoning."""

    name = "opportunity"
    stage = AgentStage.OPPORTUNITY_ANALYSIS

    def __init__(self, llm: LLMClient | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.llm = llm or LLMClient()

    def _evaluate_service_for_company(
        self,
        service: dict[str, Any],
        company: dict[str, Any],
        evidences: list[dict[str, Any]],
    ) -> ServiceOpportunity | None:
        code = service.get("code", "")
        name = service.get("name", code)
        rules = service.get("qualificationRules") or service.get("qualification_rules") or {}
        configured_keywords = rules.get("keywords", []) if isinstance(rules, dict) else []
        def as_terms(value: Any) -> list[str]:
            if isinstance(value, str):
                return [term.strip() for term in value.split(",") if term.strip()]
            if isinstance(value, (list, tuple, set)):
                return [str(term).strip() for term in value if str(term).strip()]
            return []

        keywords = [
            str(value).strip().lower()
            for value in [
                *as_terms(service.get("keywords")),
                *as_terms(configured_keywords),
                *as_terms(service.get("signals")),
            ]
            if str(value).strip()
        ]
        keywords = list(dict.fromkeys(keywords))

        matched_evs: list[dict[str, Any]] = []
        for ev in evidences:
            if ev.get("service") == code:
                matched_evs.append(ev)
                continue
            if ev.get("signal_type") in NEUTRAL_SIGNAL_TYPES:
                continue
            haystack = f"{ev.get('signal', '')} {ev.get('raw_text', '')}"
            if any(_has_affirmative_keyword(haystack, kw) for kw in keywords):
                matched_evs.append(ev)

        # Consume validated, observed website claims from raw_data["evidence_claims"]
        # (with exact source_url and negation filtering) so real crawled facts drive fit.
        raw_claims = (company.get("raw_data") or {}).get("evidence_claims") or []
        for claim in raw_claims:
            if not isinstance(claim, dict):
                continue
            if claim.get("status") != "VERIFIED" or claim.get("basis") != "OBSERVED":
                continue
            if claim.get("field") not in _CLAIM_FIELDS_FOR_FIT:
                continue
            src_url = (claim.get("source_url") or "").strip()
            if not src_url:
                continue
            excerpt_text = str(claim.get("excerpt") or "").strip()
            claim_text = excerpt_text or str(claim.get("value") or "").strip()
            if any(_has_affirmative_keyword(claim_text, kw) for kw in keywords):
                matched_evs.append(
                    {
                        "service": code,
                        "signal": claim.get("excerpt") or str(claim.get("value") or ""),
                        "signal_type": "WEBSITE_CLAIM",
                        "source_url": src_url,
                        "raw_text": claim.get("excerpt") or "",
                    }
                )

        # Structural profile hints (still strictly derived from observed company attributes)
        profile_hits: list[str] = []
        if code == "FBR_INVOICING" and company.get("is_sales_tax_registered"):
            profile_hits.append("Sales tax / FBR ATL active")
        # No hints from what we did not see: an unobserved website or checkout is not a gap.
        if code == "WMS" and company.get("has_warehouse"):
            profile_hits.append("Warehouse operations observed")
        if code == "ORDER_BOOKING" and (company.get("has_field_sales_team") or company.get("has_distributor_network")):
            profile_hits.append("Field sales or distributor network observed")

        if code == "ECOMMERCE" and not company.get("website_has_ecommerce"):
            for social_key in ("facebook_data", "instagram_data"):
                social = company.get(social_key) or {}
                if isinstance(social, dict) and social.get("ordering_method") in ("MANUAL_DM_WHATSAPP", "MANUAL_PHONE_COD"):
                    social_url = company.get("facebook_url") or company.get("instagram_url") or company.get("source_url")
                    if social_url:
                        matched_evs.append(
                            {
                                "service": code,
                                "signal": f"Social ordering uses {social['ordering_method']} without online checkout",
                                "signal_type": "SOCIAL_GAP_SIGNAL",
                                "source_url": social_url,
                                "raw_text": "",
                            }
                        )
                        break

        gap_matrix = (company.get("raw_data") or {}).get("system_gap_matrix") or {}
        if isinstance(gap_matrix, dict) and gap_matrix.get("has_website") and gap_matrix.get("source_url"):
            missing = gap_matrix.get("missing_systems") or []
            if code in missing:
                profile_hits.append(f"Observed website gap: {code} not detected on crawled site")
                matched_evs.append(
                    {
                        "service": code,
                        "signal": f"Website audit: {code} capability not observed on {gap_matrix['source_url']}",
                        "signal_type": "WEBSITE_GAP_AUDIT",
                        "source_url": gap_matrix["source_url"],
                        "raw_text": "",
                    }
                )

        if not matched_evs and not profile_hits:
            return None

        signal_types = [str(ev.get("signal_type", "")) for ev in matched_evs if ev.get("signal_type")]
        evidence_urls = list(dict.fromkeys(ev["source_url"] for ev in matched_evs if ev.get("source_url")))

        if any(st in DIRECT_CONFIRMED_SIGNAL_TYPES for st in signal_types):
            raw_status = NeedStatus.CONFIRMED
            confidence = min(0.95, 0.78 + 0.05 * len(matched_evs))
        elif matched_evs:
            raw_status = NeedStatus.PROBABLE
            confidence = min(0.84, 0.60 + 0.06 * len(matched_evs))
        else:
            raw_status = NeedStatus.POSSIBLE
            confidence = 0.45

        final_status = enforce_need_status(raw_status, signal_types)
        rationale_parts = [ev.get("signal", "") for ev in matched_evs[:2]] + profile_hits[:2]
        rationale = "; ".join(p for p in rationale_parts if p) or "Observed structural signal match."

        return ServiceOpportunity(
            service=code,
            service_name=name,
            need_status=final_status,
            confidence=round(confidence, 2),
            rationale=rationale,
            supporting_signal_types=list(dict.fromkeys(signal_types)),
            evidence_urls=evidence_urls,
        )

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        companies = list(state.get("enriched_companies") or [])
        evidences_by_company = dict(state.get("evidences_by_company") or {})
        service_configs = list(state.get("service_configs") or []) or list(DEFAULT_SERVICE_CATALOG)
        requested_codes = state.get("config", {}).get("serviceCodes") or state.get("config", {}).get("service_codes") or []
        if isinstance(requested_codes, list) and requested_codes:
            requested_code_set = {str(code).strip() for code in requested_codes if str(code).strip()}
            service_configs = [item for item in service_configs if str(item.get("code")) in requested_code_set]

        opportunities_by_company: dict[str, list[dict[str, Any]]] = {}
        flat_opportunities: list[dict[str, Any]] = []

        for comp in companies:
            key = comp.get("_company_key") or (comp.get("domain") or comp.get("name", "")).lower()
            comp_evs = evidences_by_company.get(key, [])
            opps: list[ServiceOpportunity] = []

            for svc in service_configs:
                opp = self._evaluate_service_for_company(svc, comp, comp_evs)
                if opp is not None:
                    opps.append(opp)

            # Sort highest confidence & CONFIRMED first
            status_rank = {
                NeedStatus.CONFIRMED: 3,
                NeedStatus.PROBABLE: 2,
                NeedStatus.POSSIBLE: 1,
                NeedStatus.UNKNOWN: 0,
            }
            opps.sort(key=lambda o: (status_rank[o.need_status], o.confidence), reverse=True)
            service_by_code = {str(item.get("code")): item for item in service_configs}
            serialized = []
            for opportunity in opps:
                item = opportunity.model_dump(mode="json")
                service_config = service_by_code.get(opportunity.service, {})
                item["dm_roles"] = list(service_config.get("dmRoles") or service_config.get("dm_roles") or [])
                serialized.append(item)
            opportunities_by_company[key] = serialized
            flat_opportunities.extend(serialized)

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "services_evaluated": len(service_configs),
            "opportunities_found": len(flat_opportunities),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "opportunities_by_company": opportunities_by_company,
            "opportunities": flat_opportunities,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
