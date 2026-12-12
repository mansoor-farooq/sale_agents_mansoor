"""Offline regression for preserving A2's official-domain review queue."""

import asyncio

from agents.a2_identity import IdentityResolutionAgent
from orchestrator.state import AgentState


class EmptyCompanyDB:
    def get_existing_companies(self, _org_id):
        return []


def test_a2_returns_pending_domain_review_queue_and_clears_unconfirmed_domain(monkeypatch):
    assert "domain_review_queue" in AgentState.__annotations__

    async def unresolved(_company, *, org_id):
        assert org_id == "tenant-review"
        return {
            "status": "UNKNOWN",
            "review_required": True,
            "candidate_scores": [{
                "candidate_domain": "candidate.example",
                "score": 12,
                "signals": [{"code": "source_provided_website", "matched": False}],
            }],
            "reasons": ["insufficient_first_party_evidence"],
        }

    monkeypatch.setattr("agents.a2_identity.resolve_official_domain", unresolved)
    result = asyncio.run(IdentityResolutionAgent(db=EmptyCompanyDB())._aexecute({
        "org_id": "tenant-review",
        "raw_companies": [{
            "name": "Example Foods",
            "domain": "candidate.example",
            "website": "https://candidate.example/",
            "primary_source": "LAYER_L_WIKIDATA",
            "source_url": "https://www.wikidata.org/entity/Q12345",
            "source_urls": ["https://www.wikidata.org/entity/Q12345"],
        }],
    }))

    queue = result["domain_review_queue"]
    assert len(queue) == 1
    assert queue[0]["company_name"] == "Example Foods"
    assert queue[0]["source"] == "LAYER_L_WIKIDATA"
    assert queue[0]["source_url"] == "https://www.wikidata.org/entity/Q12345"
    assert queue[0]["status"] == "UNKNOWN"
    assert queue[0]["approval_status"] == "PENDING_REVIEW"
    assert queue[0]["candidate_scores"][0]["candidate_domain"] == "candidate.example"
    assert queue[0]["reasons"] == ["insufficient_first_party_evidence"]
    assert result["stage_results"]["identity_resolve"]["domain_review_count"] == 1

    company = result["deduplicated_companies"][0]
    assert company["domain"] is None
    assert company["website"] is None
    assert company["raw_data"]["source_website_candidate"] == "https://candidate.example/"
