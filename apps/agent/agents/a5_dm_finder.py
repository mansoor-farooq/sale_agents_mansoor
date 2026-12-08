from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any

from agents.base import BaseAgent
from models.decision_maker import RawDecisionMaker
from models.enums import AgentStage, JobStatus, PersonStatus, PhoneSource
from tools.identity_matcher import normalize_name

ROLE_PATTERN = re.compile(
    r"([A-Z][a-z]+\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s*(?:-|–|,|\(|is)\s*"
    r"(CEO|Chief Executive Officer|Managing Director|CFO|Chief Financial Officer|CTO|COO|"
    r"Head of IT|IT Manager|Finance Director|Supply Chain Director|Operations Manager)",
)


class DecisionMakerFinderAgent(BaseAgent):
    """A5: Pakistan source-order DM finder (Rule 1 source_url mandatory, Rule 7 zero fabrication)."""

    name = "dm_finder"
    stage = AgentStage.DM_FINDER

    @staticmethod
    def _extract_from_team_snippets(
        snippets: list[str],
        company_id: str | None,
        preferred_roles: list[str] | None = None,
    ) -> list[RawDecisionMaker]:
        found: list[RawDecisionMaker] = []
        seen_names: set[str] = set()
        custom_roles = [str(role).strip() for role in (preferred_roles or []) if str(role).strip()]
        role_pattern = ROLE_PATTERN
        if custom_roles:
            role_options = sorted(set(custom_roles), key=len, reverse=True)
            role_pattern = re.compile(
                r"([A-Z][a-z]+\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s*(?:-|–|,|\(|is)\s*("
                # Only the role is case-insensitive; the name must stay capitalised.
                + "(?i:" + "|".join(re.escape(role) for role in role_options) + ")"
                + r")\b",
            )
        for entry in snippets:
            if "::" in entry:
                src_url, text = entry.split("::", 1)
                src_url = src_url.strip()
            else:
                continue
            if not src_url:
                continue
            for match in role_pattern.finditer(text):
                full_name = match.group(1).strip()
                job_title = match.group(2).strip()
                norm = normalize_name(full_name)
                if not norm or norm in seen_names:
                    continue
                seen_names.add(norm)
                found.append(
                    RawDecisionMaker(
                        company_id=company_id,
                        full_name=full_name,
                        normalized_name=norm,
                        job_title=job_title,
                        person_status=PersonStatus.PROBABLE_MATCH,
                        source_url=src_url,
                        source_type="LAYER_G_WEBSITE",
                        source_reliability=0.90,
                        confidence_score=0.80,
                        priority=len(found) + 1,
                    )
                )
        return found

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        companies = list(state.get("enriched_companies") or [])
        dm_by_company: dict[str, list[dict[str, Any]]] = {}
        flat_dms: list[dict[str, Any]] = []

        for comp in companies:
            key = comp.get("_company_key") or (comp.get("domain") or comp.get("name", "")).lower()
            comp_id = comp.get("id")
            raw_data = comp.get("raw_data") or {}
            candidates: list[RawDecisionMaker] = []
            service_opportunities = (state.get("opportunities_by_company") or {}).get(key, [])
            preferred_roles = [
                str(role)
                for opportunity in service_opportunities
                for role in (opportunity.get("dm_roles") or [])
            ]

            # 1. Website leadership/team pages
            team_snippets = raw_data.get("website_team_snippets") or []
            candidates.extend(self._extract_from_team_snippets(team_snippets, comp_id, preferred_roles))

            # 2. Chamber representative
            rep = raw_data.get("chamber_representative")
            rep_url = raw_data.get("chamber_source_url") or comp.get("source_url")
            if rep and rep_url:
                candidates.append(
                    RawDecisionMaker(
                        company_id=comp_id,
                        full_name=str(rep).strip(),
                        normalized_name=normalize_name(str(rep)),
                        job_title=str(raw_data.get("chamber_rep_title") or "Chamber Representative"),
                        person_status=PersonStatus.PROBABLE_MATCH,
                        source_url=rep_url,
                        source_type="LAYER_C_CHAMBERS",
                        source_reliability=0.88,
                        confidence_score=0.75,
                        priority=len(candidates) + 1,
                    )
                )

            # 3. Explicitly observed DMs from public social/news/B2B data (must have source_url)
            for item in [*(raw_data.get("observed_dms") or []), *(raw_data.get("b2b_contacts") or [])]:
                src = (item.get("source_url") or "").strip()
                if not src:
                    continue
                full_name = item.get("full_name")
                candidates.append(
                    RawDecisionMaker(
                        company_id=comp_id,
                        full_name=full_name,
                        normalized_name=normalize_name(full_name) if full_name else None,
                        job_title=item.get("job_title"),
                        department=item.get("department"),
                        seniority=item.get("seniority"),
                        linkedin_url=item.get("linkedin_url"),
                        business_email=item.get("business_email"),
                        work_phone=item.get("work_phone"),
                        person_status=PersonStatus.PROBABLE_MATCH if full_name else PersonStatus.UNVERIFIED,
                        source_url=src,
                        source_type=item.get("source_type") or "LAYER_I_B2B",
                        source_reliability=float(item.get("source_reliability") or 0.80),
                        confidence_score=float(item.get("confidence") or 0.70),
                        priority=len(candidates) + 1,
                    )
                )

            # 4. Keep an official company route in state for outreach fallback, but do not
            # treat it as a DecisionMaker. Persistence filters unnamed routes as well.
            if not candidates:
                fallback_url = (
                    comp.get("website")
                    or comp.get("facebook_url")
                    or comp.get("source_url")
                )
                if fallback_url:
                    candidates.append(
                        RawDecisionMaker(
                            company_id=comp_id,
                            full_name=None,
                            job_title="General Business Contact Route",
                            business_email=comp.get("main_email"),
                            work_phone=comp.get("main_phone"),
                            whatsapp_business=comp.get("whatsapp_number"),
                            phone_source=PhoneSource.PUBLICLY_LISTED if comp.get("main_phone") else PhoneSource.UNVERIFIED,
                            person_status=PersonStatus.UNVERIFIED,
                            source_url=fallback_url,
                            source_type=comp.get("primary_source") or "LAYER_G_WEBSITE",
                            source_reliability=float(comp.get("source_reliability") or 0.7),
                            confidence_score=0.45,
                            is_fallback_route=True,
                            fallback_channel=(
                                "whatsapp"
                                if comp.get("whatsapp_number")
                                else ("email" if comp.get("main_email") else "phone_or_web")
                            ),
                            priority=1,
                        )
                    )

            serialized = [dm.model_dump(mode="json") for dm in candidates if dm.source_url]
            dm_by_company[key] = serialized
            flat_dms.extend(serialized)

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "decision_makers_found": len(flat_dms),
            "named_decision_makers_found": sum(1 for dm in flat_dms if (dm.get("full_name") or "").strip()),
            "fallback_routes_found": sum(1 for dm in flat_dms if dm.get("is_fallback_route")),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "decision_makers_by_company": dm_by_company,
            "decision_makers": flat_dms,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
