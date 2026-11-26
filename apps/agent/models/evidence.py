from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field, field_validator


class BusinessSignal(BaseModel):
    signal: str
    signal_type: str
    service: str | None = None
    source_url: str
    source_type: str
    source_layer: int | None = None
    source_reliability: float = Field(default=0.7, ge=0.0, le=1.0)
    raw_text: str | None = None
    confidence: float = Field(default=0.6, ge=0.0, le=1.0)
    metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator("source_url")
    @classmethod
    def require_source_url(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("BusinessSignal must include a non-empty source_url (Rule 1)")
        return cleaned


class EvidenceRecord(BaseModel):
    id: str | None = None
    company_id: str | None = None
    lead_id: str | None = None
    service: str | None = None
    signal: str
    signal_type: str
    source_url: str
    source_type: str
    source_layer: int | None = None
    source_reliability: float | None = 0.7
    raw_text: str | None = None
    date_found: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    expires_at: datetime | None = None
    is_verified: bool = False

    @field_validator("source_url")
    @classmethod
    def require_source_url(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("EvidenceRecord must include a non-empty source_url (Rule 1)")
        return cleaned
