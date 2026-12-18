from __future__ import annotations

from datetime import datetime, timezone
import hashlib
from typing import Any

from pydantic import ValidationError

from agents.base import BaseAgent
from models.enums import AgentStage, EmailStatus, JobStatus, LeadCategory, LeadStatus, NeedStatus
from models.lead import ScoredLead, ScoringBreakdown, ServiceOpportunity
from tools.db import DEFAULT_SCORING_CONFIG
from tools.eligibility import IcpPolicy
from tools.claims import SourceDocument, validate_evidence
from tools.evidence_shadow import attach_gemini_validation, build_shadow_decision
from tools.llm import LLMClient
from tools import provider_policy

DIMENSION_KEYS = (
    "serviceRelevance",
    "businessFit",
    "needEvidence",
    "companyPotential",
    "dmAvailability",
    "contactAvailability",
    "dataConfidence",
    "freshness",
)


def _rehydrate_validator_sources(company: dict[str, Any]) -> list[SourceDocument]:
    """Recover only source text that exactly matches a retained page-sample hash."""
    raw = company.get("raw_data")
    if not isinstance(raw, dict):
        return []
    sample = raw.get("website_text_sample")
    records = raw.get("evidence_sources")
    if not isinstance(sample, str) or not sample or not isinstance(records, list):
        return []
    sample_hash = hashlib.sha256(sample.encode()).hexdigest()
    sources = []
    for record in records:
        if not isinstance(record, dict) or record.get("content_hash") != sample_hash:
            continue
        try:
            sources.append(SourceDocument.model_validate({**record, "text": sample}))
        except (ValidationError, TypeError, ValueError):
            continue
    return sources


def _pending_validator_error(claims: Any, reason: str) -> dict[str, Any]:
    decisions = []
    if isinstance(claims, list):
        for item in claims:
            claim_id = item.get("id") if isinstance(item, dict) else getattr(item, "id", None)
            decisions.append({
                "claim_id": str(claim_id or "UNKNOWN"),
                "verdict": "PENDING_VALIDATION",
                "validation_status": "PENDING_VALIDATION",
                "accepted": False,
                "reason": reason,
            })
    return {"status": "ERROR", "reason": reason, "decisions": decisions}


def resolve_8d_weights(raw_weights: dict[str, Any] | None) -> dict[str, float]:
    """Normalize either 8-dimension weights or 4-dimension Prisma seed weights into 8-dimension weights summing to 1.0."""
    default_w = dict(DEFAULT_SCORING_CONFIG["weights"])
    if not raw_weights:
        return default_w

    if all(k in raw_weights for k in DIMENSION_KEYS):
        weights = {k: float(raw_weights[k]) for k in DIMENSION_KEYS}
    elif "serviceNeedStrength" in raw_weights:
        # Map 4-bucket Prisma seed weights cleanly onto the 8 dimensions
        sn = float(raw_weights.get("serviceNeedStrength", 0.25))
        cf = float(raw_weights.get("companyFit", 0.25))
        dm = float(raw_weights.get("decisionMakerReachability", 0.25))
        eq = float(raw_weights.get("evidenceQuality", 0.25))
        weights = {
            "serviceRelevance": sn * 0.50,
            "needEvidence": sn * 0.50,
            "businessFit": cf * 0.55,
            "companyPotential": cf * 0.45,
            "dmAvailability": dm * 0.50,
            "contactAvailability": dm * 0.50,
            "dataConfidence": eq * 0.60,
            "freshness": eq * 0.40,
        }
    else:
        weights = {k: float(raw_weights.get(k, default_w[k])) for k in DIMENSION_KEYS}

    total = sum(weights.values())
    if total <= 0:
        return default_w
    return {k: round(v / total, 4) for k, v in weights.items()}


def classify_lead(score: float, thresholds: dict[str, Any] | None) -> LeadCategory:
    t = thresholds or DEFAULT_SCORING_CONFIG["thresholds"]
    if score >= float(t.get("hot", 80)):
        return LeadCategory.HOT
    if score >= float(t.get("strong", 60)):
        return LeadCategory.STRONG
    if score >= float(t.get("potential", 40)):
        return LeadCategory.POTENTIAL
    return LeadCategory.LOW_PRIORITY


class LeadScoringAgent(BaseAgent):
    """A8: Scores leads 0-100 across 8 dimensions using org ScoringConfig weights & thresholds."""

    name = "scoring"
    stage = AgentStage.LEAD_SCORING

    @staticmethod
    def _freshness_from_evidences(evidences: list[dict[str, Any]]) -> float:
        """Compute freshness from actual source/observed dates, never crawl timestamp."""
        now = datetime.now(timezone.utc)
        freshest_days: int | None = None
        for ev in evidences:
            raw_date = ev.get("observed_at") or ev.get("published_at") or ev.get("source_date")
            if not raw_date:
                continue
            dt: datetime | None = None
            if isinstance(raw_date, datetime):
                dt = raw_date if raw_date.tzinfo else raw_date.replace(tzinfo=timezone.utc)
            elif isinstance(raw_date, str):
                try:
                    parsed = datetime.fromisoformat(raw_date.replace("Z", "+00:00"))
                    dt = parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
                except ValueError:
                    dt = None
            if dt is None or dt > now:
                continue
            age_days = (now - dt).days
            if freshest_days is None or age_days < freshest_days:
                freshest_days = age_days
        if freshest_days is None:
            return 40.0
        if freshest_days <= 90:
            return 95.0
        if freshest_days <= 180:
            return 75.0
        return 40.0

    def _score_company(
        self,
        company: dict[str, Any],
        opps: list[dict[str, Any]],
        dms: list[dict[str, Any]],
        evidences: list[dict[str, Any]],
        weights: dict[str, float],
        thresholds: dict[str, Any],
    ) -> ScoringBreakdown:
        top_opp = opps[0] if opps else {}
        top_conf = float(top_opp.get("confidence", 0.0))
        service_relevance = min(100.0, top_conf * 100.0 if opps else 20.0)

        business_fit = 40.0
        if company.get("city"):
            business_fit += 15.0
        if company.get("industry"):
            business_fit += 15.0
        if company.get("is_sales_tax_registered"):
            business_fit += 15.0
        if company.get("has_website"):
            business_fit += 15.0
        business_fit = min(100.0, business_fit)

        confirmed_cnt = sum(1 for o in opps if o.get("need_status") == NeedStatus.CONFIRMED.value)
        probable_cnt = sum(1 for o in opps if o.get("need_status") == NeedStatus.PROBABLE.value)
        need_evidence = min(100.0, 25.0 + confirmed_cnt * 35.0 + probable_cnt * 20.0 + min(len(evidences), 3) * 10.0)

        emp = company.get("estimated_employees") or 0
        company_potential = 45.0
        if emp >= 100:
            company_potential += 35.0
        elif emp >= 25:
            company_potential += 20.0
        if company.get("has_multiple_branches") or company.get("has_warehouse"):
            company_potential += 20.0
        if company.get("has_distributor_network"):
            company_potential += 10.0
        company_potential = min(100.0, company_potential)

        named_dms = [d for d in dms if d.get("full_name")]
        dm_availability = 90.0 if named_dms else (50.0 if dms else 15.0)

        has_verified_email = any(
            d.get("email_status") in (EmailStatus.VERIFIED.value, EmailStatus.LIKELY_VALID.value)
            for d in dms
        )
        has_any_contact = any(
            d.get("business_email") or d.get("work_phone") or d.get("whatsapp_business")
            for d in dms
        )
        contact_availability = 90.0 if has_verified_email else (60.0 if has_any_contact else 20.0)

        reliabilities = [float(ev.get("source_reliability") or 0.7) for ev in evidences]
        avg_rel = sum(reliabilities) / len(reliabilities) if reliabilities else 0.55
        data_confidence = min(100.0, avg_rel * 100.0)

        freshness = self._freshness_from_evidences(evidences)

        dims = {
            "serviceRelevance": round(service_relevance, 2),
            "businessFit": round(business_fit, 2),
            "needEvidence": round(need_evidence, 2),
            "companyPotential": round(company_potential, 2),
            "dmAvailability": round(dm_availability, 2),
            "contactAvailability": round(contact_availability, 2),
            "dataConfidence": round(data_confidence, 2),
            "freshness": round(freshness, 2),
        }
        total = round(sum(dims[k] * weights[k] for k in DIMENSION_KEYS), 2)
        category = classify_lead(total, thresholds)
        return ScoringBreakdown(
            **dims,
            totalScore=total,
            weightsApplied=weights,
            category=category,
        )

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        org_id = state.get("org_id") or ""
        campaign_id = state.get("campaign_id")
        companies = list(state.get("enriched_companies") or [])
        opps_by_comp = dict(state.get("opportunities_by_company") or {})
        dm_by_comp = dict(state.get("decision_makers_by_company") or {})
        evs_by_comp = dict(state.get("evidences_by_company") or {})
        transient_sources_by_company = dict(state.get("transient_source_documents_by_company") or {})
        scoring_cfg = state.get("scoring_config") or DEFAULT_SCORING_CONFIG

        icp_policy = None
        raw_icp_policy = state.get("icp_policy")
        if raw_icp_policy:
            try:
                icp_policy = IcpPolicy.model_validate(raw_icp_policy)
            except (ValidationError, TypeError, ValueError):
                icp_policy = None

        raw_exclusion_entries = state.get("exclusion_entries")
        exclusion_entries = raw_exclusion_entries if isinstance(raw_exclusion_entries, list) else []

        weights = resolve_8d_weights(scoring_cfg.get("weights"))
        thresholds = scoring_cfg.get("thresholds") or DEFAULT_SCORING_CONFIG["thresholds"]

        scored_leads: list[dict[str, Any]] = []
        for comp in companies:
            key = comp.get("_company_key") or (comp.get("domain") or comp.get("name", "")).lower()
            opps = opps_by_comp.get(key, [])
            dms = dm_by_comp.get(key, [])
            evs = evs_by_comp.get(key, [])

            breakdown = self._score_company(comp, opps, dms, evs, weights, thresholds)
            primary_svc = opps[0]["service"] if len(opps) >= 1 else None
            secondary_svc = opps[1]["service"] if len(opps) >= 2 else None
            cross_sell_svc = opps[2]["service"] if len(opps) >= 3 else None

            review_reasons: list[str] = []
            if breakdown.dataConfidence < 55:
                review_reasons.append("Low source confidence (< 55%)")
            if len(evs) == 0:
                review_reasons.append("No observed supporting evidence")
            if comp.get("website") and comp.get("domain") and comp["domain"].lower() not in comp["website"].lower():
                review_reasons.append("Domain and website URL mismatch")
            if not opps:
                review_reasons.append("No matched service opportunity")

            status = (
                LeadStatus.QUALIFIED
                if breakdown.category in (LeadCategory.HOT, LeadCategory.STRONG) and not review_reasons
                else LeadStatus.NEEDS_REVIEW
            )

            evidence_shadow = build_shadow_decision(
                comp, org_id=org_id, policy=icp_policy,
                exclusion_entries=exclusion_entries,
            )
            raw_data = comp.get("raw_data") if isinstance(comp.get("raw_data"), dict) else {}
            raw_claims = raw_data.get("evidence_claims")
            raw_claims = raw_claims if isinstance(raw_claims, list) else []
            transient_sources = transient_sources_by_company.get(key) or []
            transient_sources = [source for source in transient_sources if isinstance(source, SourceDocument)]
            validator_sources = transient_sources or _rehydrate_validator_sources(comp)
            if provider_policy.FREE_ONLY_LOCKDOWN:
                gemini_validation = _pending_validator_error(raw_claims, "disabled_by_free_only_policy")
                gemini_validation["status"] = "SKIPPED"
            else:
                try:
                    gemini_validation = await validate_evidence(
                        raw_claims,
                        validator_sources,
                        org_id=str(org_id),
                        company_id=str(comp.get("id") or comp.get("_company_key") or
                                        (comp.get("domain") or comp.get("normalized_name") or comp.get("name") or "").lower()),
                        company_domain=str(comp.get("domain") or comp.get("website") or ""),
                        llm=LLMClient(provider="gemini"),
                    )
                except Exception:
                    # Validator infrastructure is audit-only; a failure must not
                    # block or revise the already-computed legacy lead decision.
                    gemini_validation = _pending_validator_error(raw_claims, "final_validator_stage_failed")
            evidence_shadow = attach_gemini_validation(evidence_shadow, gemini_validation, raw_claims)

            lead = ScoredLead(
                org_id=org_id,
                company_id=comp.get("id") or key,
                campaign_id=campaign_id,
                primary_service=primary_svc,
                secondary_service=secondary_svc,
                cross_sell_service=cross_sell_svc,
                service_opportunities=[ServiceOpportunity(**o) for o in opps],
                lead_score=breakdown.totalScore,
                lead_category=breakdown.category,
                scoring_breakdown=breakdown,
                status=status,
                metadata={"_company_key": key, "reviewReasons": review_reasons,
                          "evidenceShadow": evidence_shadow},
            )
            scored_leads.append(lead.model_dump(mode="json"))

        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.COMPLETED.value,
            "scored_leads": len(scored_leads),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "current_stage": self.stage.value,
            "status": JobStatus.RUNNING.value,
            "scored_leads": scored_leads,
            "stage_results": stage_results,
            "errors": list(state.get("errors") or []),
        }
