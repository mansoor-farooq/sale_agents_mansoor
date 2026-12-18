from __future__ import annotations

from datetime import datetime, timezone
import json
import re
from typing import Any

from agents.base import BaseAgent
from models.decision_maker import RawDecisionMaker
from models.enums import AgentStage, JobStatus, PersonStatus, PhoneSource
from tools.identity_matcher import normalize_name
from tools.llm import LLMClient
from tools.query_builder import QueryBuilder

_DEFAULT_ROLES = (
    "CEO|Chief Executive Officer|Managing Director|CFO|Chief Financial Officer|CTO|COO|"
    "Head of IT|IT Manager|Finance Director|Supply Chain Director|Operations Manager|"
    "Production Manager|Plant Manager|Factory Manager|Warehouse Manager|Distribution Manager|"
    "Procurement Manager|Supply Chain Manager|Commercial Manager|Marketing Manager|"
    "Sales Manager|HR Manager|Human Resources Manager|Director|Founder|Owner|"
    "General Manager|Head of Sales|Sales Director"
)
_EXECUTIVE_TITLE_PATTERN = re.compile(
    r"\b(?:ceo|chief executive officer|managing director|director|chairman|chairperson|"
    r"president|founder|co-founder|owner|cfo|chief financial officer|coo|chief operating officer|"
    r"cto|chief technology officer)\b",
    re.I,
)
_MANAGER_TITLE_PATTERN = re.compile(
    r"\b(?:manager|head of|supervisor|plant|factory|warehouse|distribution|procurement|"
    r"operations|production|commercial|marketing|sales|finance|hr|human resources)\b",
    re.I,
)
_NAME_GROUP = r"([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})"

ROLE_PATTERN = re.compile(
    rf"{_NAME_GROUP}\s*(?:-|–|,|\(|\||\bis\b|\n+)\s*({_DEFAULT_ROLES})\b",
)
TITLE_FIRST_PATTERN = re.compile(
    rf"\b({_DEFAULT_ROLES})\s*(?::|-|–|\|)\s*{_NAME_GROUP}\b",
)


class DecisionMakerFinderAgent(BaseAgent):
    """A5: Pakistan source-order DM finder (Rule 1 source_url mandatory, Rule 7 zero fabrication)."""

    name = "dm_finder"
    stage = AgentStage.DM_FINDER

    def __init__(self, search_source: Any = None, llm: LLMClient | None = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.search_source = search_source
        self.llm = llm or LLMClient()

    async def _extract_with_llm(
        self,
        snippets: list[str],
        company_id: str | None,
    ) -> list[RawDecisionMaker]:
        """Fallback structured LLM extraction on clean Markdown team snippets (zero fabrication)."""
        if not snippets or not getattr(self.llm, "is_configured", False):
            return []
        found: list[RawDecisionMaker] = []
        seen_names: set[str] = set()
        for entry in snippets[:3]:
            if "::" not in entry:
                continue
            src_url, text = entry.split("::", 1)
            src_url, text = src_url.strip(), text.strip()
            if not src_url or not text:
                continue
            prompt = (
                "Extract leadership/decision makers explicitly named in the text below.\n"
                "Return ONLY a JSON array of objects with keys: full_name, job_title, linkedin_url, personal_email.\n"
                "Do NOT invent any name, title, URL, or email not present in the text. Return [] if none.\n\n"
                f"Text:\n{text[:3000]}"
            )
            try:
                raw = await self.llm.generate(
                    prompt,
                    system="Extract only explicitly named people from the provided text as a JSON array.",
                    max_tokens=400,
                )
                if not raw:
                    continue
                match = re.search(r"\[[\s\S]*\]", str(raw))
                items = json.loads(match.group(0)) if match else []
            except Exception:
                continue
            if not isinstance(items, list):
                continue
            lower_text = text.lower()
            for item in items:
                if not isinstance(item, dict):
                    continue
                full_name = str(item.get("full_name") or "").strip()
                if not full_name or full_name.lower() not in lower_text:
                    continue
                norm = normalize_name(full_name)
                if not norm or norm in seen_names:
                    continue
                seen_names.add(norm)
                li_url = str(item.get("linkedin_url") or "").strip() or None
                if li_url and li_url.lower() not in lower_text:
                    li_url = None
                p_email = str(item.get("personal_email") or "").strip() or None
                if p_email and p_email.lower() not in lower_text:
                    p_email = None
                job_title = str(item.get("job_title") or "").strip() or None
                if job_title and job_title.lower() not in lower_text:
                    job_title = None
                found.append(
                    RawDecisionMaker(
                        company_id=company_id,
                        full_name=full_name,
                        normalized_name=norm,
                        job_title=job_title,
                        linkedin_url=li_url,
                        personal_email=p_email,
                        person_status=PersonStatus.PROBABLE_MATCH,
                        source_url=src_url,
                        source_type="LAYER_G_WEBSITE",
                        source_reliability=0.88,
                        confidence_score=0.78,
                        priority=len(found) + 1,
                    )
                )
        return found

    @staticmethod
    def _extract_from_team_snippets(
        snippets: list[str],
        company_id: str | None,
        preferred_roles: list[str] | None = None,
        source_type: str = "LAYER_G_WEBSITE",
    ) -> list[RawDecisionMaker]:
        found: list[RawDecisionMaker] = []
        seen_names: set[str] = set()
        custom_roles = [str(role).strip() for role in (preferred_roles or []) if str(role).strip()]
        role_pattern = ROLE_PATTERN
        title_first_pattern = TITLE_FIRST_PATTERN
        if custom_roles:
            role_options = sorted(set(custom_roles), key=len, reverse=True)
            roles_re = "(?i:" + "|".join(re.escape(role) for role in role_options) + ")"
            role_pattern = re.compile(
                rf"{_NAME_GROUP}\s*(?:-|–|,|\(|\||\bis\b|\n+)\s*({roles_re})\b",
            )
            title_first_pattern = re.compile(
                rf"\b({roles_re})\s*(?::|-|–|\|)\s*{_NAME_GROUP}\b",
            )
        for entry in snippets:
            if "::" in entry:
                src_url, text = entry.split("::", 1)
                src_url = src_url.strip()
            else:
                continue
            if not src_url:
                continue
            matches: list[tuple[str, str]] = [
                (m.group(1).strip(), m.group(2).strip()) for m in role_pattern.finditer(text)
            ]
            matches.extend(
                (m.group(2).strip(), m.group(1).strip()) for m in title_first_pattern.finditer(text)
            )
            for full_name, job_title in matches:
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
                        source_type=source_type,
                        source_reliability=0.90 if source_type == "LAYER_G_WEBSITE" else 0.78,
                        confidence_score=0.80 if source_type == "LAYER_G_WEBSITE" else 0.68,
                        priority=len(found) + 1,
                    )
                )
        return found

    async def _active_dm_search(
        self,
        comp: dict[str, Any],
        company_id: str | None,
        preferred_roles: list[str] | None = None,
    ) -> list[RawDecisionMaker]:
        """Bounded active DM search using QueryBuilder.dm_search_queries (never scrapes LinkedIn)."""
        name = (comp.get("name") or "").strip()
        if not name:
            return []
        search = self.search_source
        if search is None:
            from sources.layer_e_search import SearchEngineSource

            search = SearchEngineSource()
        raw_queries = QueryBuilder().dm_search_queries(
            company_name=name,
            domain=comp.get("domain"),
            country=comp.get("country"),
        )
        # Respect LinkedIn User Agreement: skip site:linkedin.com queries.
        safe_queries = [q for q in raw_queries if "linkedin.com" not in q.lower()][:2]
        snippets: list[str] = []
        for q in safe_queries:
            try:
                hits = await search.search(q, num=5, country_code=comp.get("country"))
            except Exception:
                continue
            for hit in hits or []:
                link = (hit.get("link") or "").strip()
                if not link or "linkedin.com" in link.lower():
                    continue
                text = f"{hit.get('title') or ''} | {hit.get('snippet') or ''}".strip()
                if text:
                    snippets.append(f"{link}::{text}")
        return self._extract_from_team_snippets(
            snippets,
            company_id,
            preferred_roles=preferred_roles,
            source_type="LAYER_E_SEARCH",
        )

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        companies = list(state.get("enriched_companies") or [])
        dm_by_company: dict[str, list[dict[str, Any]]] = {}
        flat_dms: list[dict[str, Any]] = []

        for comp in companies:
            key = comp.get("_company_key") or (comp.get("domain") or comp.get("name", "")).lower()
            comp_id = comp.get("id")
            raw_data = comp.get("raw_data") or {}
            candidates: list[RawDecisionMaker] = []
            person_evidence: dict[tuple[str, str], dict[str, Any]] = {}
            free_only = bool((state.get("config") or {}).get("free_only"))
            service_opportunities = (state.get("opportunities_by_company") or {}).get(key, [])
            preferred_roles = [
                str(role)
                for opportunity in service_opportunities
                for role in (opportunity.get("dm_roles") or [])
            ]

            # 1. Website leadership/team pages (evidence-first contacts + legacy snippets)
            for contact in raw_data.get("website_contacts") or []:
                if not isinstance(contact, dict) or contact.get("field") != "person":
                    continue
                full_name = str(contact.get("full_name") or contact.get("value") or "").strip()
                src_url = str(contact.get("source_url") or "").strip()
                excerpt = str(contact.get("excerpt") or "").strip()
                if not full_name or not src_url or not excerpt:
                    continue
                title = str(contact.get("job_title") or "").strip() or None
                business_email = str(contact.get("business_email") or "").strip() or None
                work_phone = str(contact.get("work_phone") or "").strip() or None
                candidates.append(
                    RawDecisionMaker(
                        company_id=comp_id,
                        full_name=full_name,
                        normalized_name=normalize_name(full_name),
                        job_title=title,
                        business_email=business_email,
                        work_phone=work_phone,
                        phone_source=PhoneSource.PUBLICLY_LISTED if work_phone else PhoneSource.UNVERIFIED,
                        person_status=PersonStatus.PROBABLE_MATCH,
                        source_url=src_url,
                        source_type="LAYER_G_WEBSITE",
                        source_reliability=0.92,
                        confidence_score=0.82,
                        priority=len(candidates) + 1,
                    )
                )
                person_evidence[(normalize_name(full_name), src_url)] = {
                    "person.name": {
                        "value": full_name,
                        "source_url": src_url,
                        "excerpt": excerpt,
                        "observed_at": contact.get("observed_at"),
                    },
                    **({"person.role": {"value": title, "source_url": src_url, "excerpt": excerpt,
                                       "observed_at": contact.get("observed_at")}} if title else {}),
                    **({"person.email": {"value": business_email, "source_url": src_url, "excerpt": excerpt,
                                         "observed_at": contact.get("observed_at")}} if business_email else {}),
                    **({"person.phone": {"value": work_phone, "source_url": src_url, "excerpt": excerpt,
                                         "observed_at": contact.get("observed_at")}} if work_phone else {}),
                }
            team_snippets = raw_data.get("website_team_snippets") or []
            candidates.extend(self._extract_from_team_snippets(team_snippets, comp_id, preferred_roles))
            if not free_only and not candidates and team_snippets:
                candidates.extend(await self._extract_with_llm(team_snippets, comp_id))

            # 2. Chamber representative
            rep = None if free_only else raw_data.get("chamber_representative")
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
            observed_sources = (raw_data.get("observed_dms") or []) if not free_only else []
            commercial_sources = (raw_data.get("b2b_contacts") or []) if not free_only else []
            for item in [*observed_sources, *commercial_sources]:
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

            # 3b. Bounded active DM search (opt-in via config.enable_active_dm_search)
            # Only runs when no named DM was found from free website/chamber/B2B sources.
            config = state.get("config") or {}
            if not free_only and not candidates and config.get("enable_active_dm_search"):
                candidates.extend(
                    await self._active_dm_search(comp, comp_id, preferred_roles=preferred_roles)
                )

            # Named managers are a safe fallback only when no named executive,
            # owner, director, or CEO/MD candidate was observed for this company.
            named_candidates = [candidate for candidate in candidates if candidate.full_name]
            has_named_executive = any(
                _EXECUTIVE_TITLE_PATTERN.search(candidate.job_title or "")
                for candidate in named_candidates
            )
            if not has_named_executive:
                for candidate in named_candidates:
                    if _MANAGER_TITLE_PATTERN.search(candidate.job_title or ""):
                        candidate.is_fallback_route = True
                        candidate.fallback_channel = "manager_contact"
                        if candidate.source_type == "LAYER_G_WEBSITE":
                            candidate.source_type = "LAYER_G_WEBSITE_MANAGER_FALLBACK"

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

            deduped: list[RawDecisionMaker] = []
            seen_person_keys: set[str] = set()
            for dm in candidates:
                if not dm.source_url:
                    continue
                if dm.full_name:
                    clean_name = re.sub(
                        r"^(?:mr|mrs|ms|miss|dr|prof|engr)\.?\s+",
                        "",
                        dm.full_name.strip(),
                        flags=re.IGNORECASE,
                    )
                    person_key = normalize_name(clean_name)
                    if person_key and person_key in seen_person_keys:
                        continue
                    if person_key:
                        seen_person_keys.add(person_key)
                deduped.append(dm)

            serialized = [dm.model_dump(mode="json") for dm in deduped]
            for item in serialized:
                evidence = person_evidence.get((item.get("normalized_name") or "", item.get("source_url") or ""))
                if evidence:
                    item["field_evidence"] = evidence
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
