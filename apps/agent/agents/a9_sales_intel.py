from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any

from agents.base import BaseAgent
from models.enums import AgentStage, JobStatus
from models.lead import SalesIntelligence
from tools.llm import LLMClient

PITCH_NOT_GENERATED = "Pitch not generated: no language model reply. Review the evidence before outreach."
_UNSUPPORTED_METRIC_RE = re.compile(
    r"(?:\b\d+(?:\.\d+)?\s*%|\$\s*\d[\d,]*(?:\.\d+)?|\bPKR\s*\d[\d,]*(?:\.\d+)?|\bRs\.?\s*\d[\d,]*(?:\.\d+)?)",
    re.IGNORECASE,
)


def _has_ungrounded_metric(pitch: str, evidence_lines: list[str]) -> bool:
    """Block LLM pitches that invent percentages or currency figures absent from evidence."""
    evidence_blob = " ".join(evidence_lines).lower()
    for match in _UNSUPPORTED_METRIC_RE.finditer(pitch):
        token = re.sub(r"\s+", "", match.group(0).lower())
        if token not in re.sub(r"\s+", "", evidence_blob):
            return True
    return False


class SalesIntelligenceAgent(BaseAgent):
    """A9: Generates sales intelligence strictly from collected EvidenceRecords (Rule 8)."""

    name = "sales_intel"
    stage = AgentStage.SALES_INTELLIGENCE

    def __init__(self, llm: LLMClient | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.llm = llm or LLMClient()

    async def generate_for_company(
        self,
        company: dict[str, Any],
        lead: dict[str, Any],
        dms: list[dict[str, Any]],
        evidences: list[dict[str, Any]],
    ) -> SalesIntelligence:
        opportunities = lead.get("service_opportunities") or []
        service_names = {
            str(item.get("service")): item.get("service_name")
            for item in opportunities
            if item.get("service") and item.get("service_name")
        }
        primary_code = lead.get("primary_service") or "Enterprise Software"
        primary_service = service_names.get(primary_code, primary_code)
        if not evidences:
            msg = "Insufficient evidence to generate pitch"
            return SalesIntelligence(
                salesIntelligenceSummary=msg,
                whyThisCompany=msg,
                whatToSell=primary_service if primary_service != "Enterprise Software" else msg,
                whoToContact=dms[0].get("full_name") or dms[0].get("job_title") if dms else msg,
                recommendedOpeningPitch=msg,
                evidence_count=0,
                grounded_in_evidence=False,
            )

        evidence_lines = [
            f"{ev.get('signal', '')} (Source: {ev.get('source_url', '')})"
            for ev in evidences
            if ev.get("source_url")
        ]
        if not evidence_lines:
            msg = "Insufficient evidence to generate pitch"
            return SalesIntelligence(
                salesIntelligenceSummary=msg,
                whyThisCompany=msg,
                whatToSell=msg,
                whoToContact=msg,
                recommendedOpeningPitch=msg,
                evidence_count=0,
                grounded_in_evidence=False,
            )

        company_name = company.get("name", "Target Company")
        who_parts = []
        for dm in dms[:2]:
            label = dm.get("full_name") or dm.get("job_title") or "General Business Contact"
            title = f" ({dm['job_title']})" if dm.get("full_name") and dm.get("job_title") else ""
            who_parts.append(f"{label}{title}")
        who_str = "; ".join(who_parts) if who_parts else "General Business Contact Route"

        why_str = "; ".join(ev.get("signal", "") for ev in evidences[:3] if ev.get("signal"))
        what_str = primary_service
        if lead.get("secondary_service"):
            secondary_code = lead["secondary_service"]
            what_str += f" + {service_names.get(secondary_code, secondary_code)}"

        pitch_prompt = (
            f"Write a concise 2-sentence B2B opening pitch for {company_name} regarding {what_str}. "
            f"Use ONLY these observed facts: {'; '.join(evidence_lines[:4])}. Do not invent any metrics or facts."
        )
        person_names = [str(dm["full_name"]).strip() for dm in dms if dm.get("full_name")]
        pitch_kwargs: dict[str, Any] = {
            "system_prompt": "You are a factual B2B sales analyst. Cite only provided evidence. Never fabricate facts.",
            "user_prompt": pitch_prompt,
            "evidence_items": evidence_lines,
        }
        if person_names and isinstance(self.llm, LLMClient):
            pitch_kwargs["person_names"] = person_names
        pitch = await self.llm.agenerate(**pitch_kwargs)
        if pitch and _has_ungrounded_metric(pitch, evidence_lines):
            pitch = None

        summary = f"{company_name}: {why_str}."
        return SalesIntelligence(
            salesIntelligenceSummary=summary,
            whyThisCompany=why_str,
            whatToSell=what_str,
            whoToContact=who_str,
            recommendedOpeningPitch=pitch or PITCH_NOT_GENERATED,
            evidence_count=len(evidence_lines),
            # True means a model wrote the pitch from the supplied evidence lines.
            # The wording is not yet checked claim by claim.
            grounded_in_evidence=pitch is not None,
        )

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        companies = {
            (c.get("_company_key") or (c.get("domain") or c.get("name", "")).lower()): c
            for c in (state.get("enriched_companies") or [])
        }
        evs_by_comp = dict(state.get("evidences_by_company") or {})
        dm_by_comp = dict(state.get("decision_makers_by_company") or {})
        scored_leads = list(state.get("scored_leads") or [])
        config = dict(state.get("config") or {})
        min_score = float(config.get("min_accuracy_score") or (80.0 if config.get("require_80_accuracy") else 0.0))

        intel_by_company: dict[str, dict[str, Any]] = {}
        intel_list: list[dict[str, Any]] = []

        for lead in scored_leads:
            key = (lead.get("metadata") or {}).get("_company_key") or lead.get("company_id", "")
            comp = companies.get(key, {"name": key})
            evs = evs_by_comp.get(key, [])
            dms = dm_by_comp.get(key, [])

            _score = lead.get("lead_score") if lead.get("lead_score") is not None else lead.get("overall_score")
            if min_score > 0 and float(_score or 0.0) < min_score:
                msg = f"Below {int(min_score)}% verification threshold; pitch skipped to save tokens."
                intel = SalesIntelligence(
                    salesIntelligenceSummary=msg,
                    whyThisCompany=msg,
                    whatToSell=lead.get("primary_service") or msg,
                    whoToContact=dms[0].get("full_name") or dms[0].get("job_title") if dms else msg,
                    recommendedOpeningPitch=msg,
                    evidence_count=len(evs),
                    grounded_in_evidence=False,
                )
            else:
                intel = await self.generate_for_company(comp, lead, dms, evs)
            intel_dict = intel.model_dump(mode="json")
            intel_by_company[key] = intel_dict
            intel_list.append(intel_dict)

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "intel_generated": len(intel_list),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "sales_intel_by_company": intel_by_company,
            "sales_intelligence": intel_list,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
