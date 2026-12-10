from __future__ import annotations

from datetime import datetime
from pydantic import BaseModel, Field, field_validator

from models.enums import EmailStatus, PersonStatus, PhoneSource


class RawDecisionMaker(BaseModel):
    id: str | None = None
    company_id: str | None = None
    full_name: str | None = None
    normalized_name: str | None = None
    job_title: str | None = None
    department: str | None = None
    seniority: str | None = None
    linkedin_url: str | None = None
    linkedin_id: str | None = None
    business_email: str | None = None
    personal_email: str | None = None
    email_status: EmailStatus = EmailStatus.UNVERIFIED
    email_verified_at: datetime | None = None
    work_phone: str | None = None
    business_mobile: str | None = None
    whatsapp_business: str | None = None
    phone_source: PhoneSource = PhoneSource.UNVERIFIED
    person_status: PersonStatus = PersonStatus.UNVERIFIED
    source_url: str
    source_type: str = "LAYER_G_WEBSITE"
    source_reliability: float = 0.7
    confidence_score: float = Field(default=0.5, ge=0.0, le=1.0)
    is_fallback_route: bool = False
    fallback_channel: str | None = None
    priority: int = 1
    relevance_to_service: str | None = None

    @field_validator("source_url")
    @classmethod
    def require_source_url(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("DecisionMaker must have a non-empty source_url (Rule 1)")
        return cleaned
