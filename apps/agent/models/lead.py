from __future__ import annotations

from typing import Any
from pydantic import BaseModel, Field

from models.enums import LeadCategory, LeadStatus, NeedStatus


class ServiceOpportunity(BaseModel):
    service: str
    service_name: str | None = None
    need_status: NeedStatus = NeedStatus.POSSIBLE
    confidence: float = Field(default=0.5, ge=0.0, le=1.0)
    rationale: str = ""
    supporting_signal_types: list[str] = Field(default_factory=list)
    evidence_urls: list[str] = Field(default_factory=list)


class ScoringBreakdown(BaseModel):
    serviceRelevance: float = Field(default=0.0, ge=0.0, le=100.0)
    businessFit: float = Field(default=0.0, ge=0.0, le=100.0)
    needEvidence: float = Field(default=0.0, ge=0.0, le=100.0)
    companyPotential: float = Field(default=0.0, ge=0.0, le=100.0)
    dmAvailability: float = Field(default=0.0, ge=0.0, le=100.0)
    contactAvailability: float = Field(default=0.0, ge=0.0, le=100.0)
    dataConfidence: float = Field(default=0.0, ge=0.0, le=100.0)
    freshness: float = Field(default=0.0, ge=0.0, le=100.0)
    totalScore: float = Field(default=0.0, ge=0.0, le=100.0)
    weightsApplied: dict[str, float] = Field(default_factory=dict)
    category: LeadCategory = LeadCategory.LOW_PRIORITY


class ScoredLead(BaseModel):
    id: str | None = None
    org_id: str
    company_id: str
    campaign_id: str | None = None
    primary_service: str | None = None
    secondary_service: str | None = None
    cross_sell_service: str | None = None
    service_opportunities: list[ServiceOpportunity] = Field(default_factory=list)
    lead_score: float = Field(default=0.0, ge=0.0, le=100.0)
    lead_category: LeadCategory = LeadCategory.LOW_PRIORITY
    scoring_breakdown: ScoringBreakdown = Field(default_factory=ScoringBreakdown)
    status: LeadStatus = LeadStatus.QUALIFIED
    metadata: dict[str, Any] = Field(default_factory=dict)


class SalesIntelligence(BaseModel):
    salesIntelligenceSummary: str
    whyThisCompany: str
    whatToSell: str
    whoToContact: str
    recommendedOpeningPitch: str
    evidence_count: int = 0
    grounded_in_evidence: bool = False
