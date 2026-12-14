from typing import Any, TypedDict


class AgentState(TypedDict, total=False):
    """Shared LangGraph state across all Sprints 3-6 multi-agent pipeline stages."""

    campaign_id: str
    org_id: str
    batch_id: str | None
    job_id: str | None
    mode: str
    config: dict[str, Any]
    # Confirmed campaign ICP snapshot forwarded from the API. Keeping this in
    # the graph schema prevents LangGraph from dropping the policy between
    # discovery/research and the company-fit/contact gates.
    icp_policy: dict[str, Any] | None
    current_stage: str
    status: str

    # Org configuration loaded from PostgreSQL (or test overrides)
    service_configs: list[dict[str, Any]]
    source_configs: list[dict[str, Any]]
    scoring_config: dict[str, Any]

    # Pipeline artifacts across A1-A9
    raw_companies: list[dict[str, Any]]
    discovered_companies: list[dict[str, Any]]
    deduplicated_companies: list[dict[str, Any]]
    resolved_identities: list[dict[str, Any]]
    identity_results: list[dict[str, Any]]
    domain_review_queue: list[dict[str, Any]]
    enriched_companies: list[dict[str, Any]]
    transient_source_documents_by_company: dict[str, list[Any]]
    research_results: list[dict[str, Any]]
    evidences_by_company: dict[str, list[dict[str, Any]]]
    evidences: list[dict[str, Any]]
    opportunities_by_company: dict[str, list[dict[str, Any]]]
    opportunities: list[dict[str, Any]]
    company_fit_by_company: dict[str, dict[str, Any]]
    contact_eligible_company_keys: list[str]
    company_fit_enforced: bool
    decision_makers_by_company: dict[str, list[dict[str, Any]]]
    decision_makers: list[dict[str, Any]]
    enriched_contacts: list[dict[str, Any]]
    verification_results: list[dict[str, Any]]
    scored_leads: list[dict[str, Any]]
    sales_intel_by_company: dict[str, dict[str, Any]]
    sales_intelligence: list[dict[str, Any]]

    # Persisted DB identifiers
    persisted_company_ids: dict[str, str]
    persisted_lead_ids: list[str]

    # Tracking & fault tolerance (Rule 3)
    stage_results: dict[str, Any]
    errors: list[dict[str, Any]]
    retry_metadata: dict[str, Any]
    should_fail: bool
    campaign_halted: bool
    provider_calls: dict[str, Any]
    run_summary: dict[str, Any]
    campaign_output_audit: dict[str, Any]
    failed_review_required: bool
