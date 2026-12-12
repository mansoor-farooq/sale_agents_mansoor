from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, PrivateAttr


class FacebookBusinessData(BaseModel):
    page_url: str
    page_name: str | None = None
    category: str | None = None
    about: str | None = None
    phone: str | None = None
    email: str | None = None
    website: str | None = None
    whatsapp_number: str | None = None
    ordering_method: str | None = None
    has_shop: bool = False
    posts_sample: list[str] = Field(default_factory=list)
    source_url: str


class InstagramBusinessData(BaseModel):
    profile_url: str
    handle: str | None = None
    bio: str | None = None
    category: str | None = None
    external_url: str | None = None
    contact_phone: str | None = None
    contact_email: str | None = None
    ordering_method: str | None = None
    source_url: str


class FBRBusinessData(BaseModel):
    ntn: str | None = None
    strn: str | None = None
    business_name: str
    status: str = "UNKNOWN"
    is_sales_tax_registered: bool = False
    tax_office: str | None = None
    tier: str | None = None
    source_url: str
    checked_at: datetime | None = None


class RawCompany(BaseModel):
    id: str | None = None
    name: str
    normalized_name: str = ""
    domain: str | None = None
    website: str | None = None
    ntn: str | None = None
    secp_id: str | None = None
    industry: str | None = None
    sub_industry: str | None = None
    business_type: str | None = None
    city: str | None = None
    area: str | None = None
    province: str | None = None
    country: str = "Pakistan"
    full_address: str | None = None
    main_phone: str | None = None
    main_email: str | None = None
    whatsapp_number: str | None = None
    linkedin_url: str | None = None
    facebook_url: str | None = None
    instagram_url: str | None = None
    tiktok_url: str | None = None
    primary_source: str = "LAYER_E_SEARCH"
    source_url: str
    source_urls: list[str] = Field(default_factory=list)
    source_reliability: float = 0.7
    raw_data: dict[str, Any] = Field(default_factory=dict)


class IdentityResult(BaseModel):
    company_key: str
    company_name: str
    matched_existing_id: str | None = None
    is_duplicate: bool = False
    duplicate_of: str | None = None
    match_reason: str | None = None
    match_confidence: float = 0.0
    merged_sources: list[str] = Field(default_factory=list)


class EnrichedCompany(RawCompany):
    _transient_source_documents: list[Any] = PrivateAttr(default_factory=list)

    has_website: bool = False
    company_size: str | None = None
    estimated_employees: int | None = None
    products: list[str] = Field(default_factory=list)
    brands: list[str] = Field(default_factory=list)
    branch_count: int | None = None
    website_has_ecommerce: bool = False
    website_last_analyzed: datetime | None = None
    twitter_url: str | None = None
    youtube_url: str | None = None
    has_facebook_business: bool = False
    has_instagram_business: bool = False
    has_tiktok_business: bool = False
    has_whatsapp_business: bool = False
    existing_erp: str | None = None
    existing_pos: str | None = None
    existing_ecommerce: str | None = None
    tech_stack_signals: list[str] = Field(default_factory=list)
    has_warehouse: bool = False
    warehouse_count: int | None = None
    has_distributor_network: bool = False
    has_field_sales_team: bool = False
    has_multiple_branches: bool = False
    is_sales_tax_registered: bool = False
    fbr_status: str | None = None
    facebook_data: FacebookBusinessData | None = None
    instagram_data: InstagramBusinessData | None = None
    fbr_data: FBRBusinessData | None = None
    sources_last_checked: dict[str, str] = Field(default_factory=dict)
    last_researched_at: datetime | None = None
