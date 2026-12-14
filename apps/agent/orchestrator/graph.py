from __future__ import annotations

import asyncio
from typing import Any, Awaitable, Callable

from langchain_core.runnables import RunnableLambda
from langgraph.graph import END, START, StateGraph

from orchestrator.nodes import (
    discovery_node,
    dm_finder_node,
    enrichment_node,
    handle_failure_node,
    identity_resolve_node,
    contact_fit_gate_node,
    contact_research_node,
    campaign_output_audit_node,
    opportunity_node,
    research_node,
    sales_intel_node,
    save_result_node,
    scoring_node,
    verification_node,
)
from orchestrator.state import AgentState

PIPELINE_SEQUENCE = [
    ("discovery", discovery_node),
    ("identity_resolve", identity_resolve_node),
    ("research", research_node),
    ("opportunity", opportunity_node),
    ("company_fit_gate", contact_fit_gate_node),
    ("contact_research", contact_research_node),
    ("dm_finder", dm_finder_node),
    ("enrichment", enrichment_node),
    ("verification", verification_node),
    ("scoring", scoring_node),
    ("sales_intel", sales_intel_node),
    ("campaign_output_audit", campaign_output_audit_node),
]


def _make_dual_runnable(
    async_fn: Callable[[AgentState], Awaitable[dict[str, Any]]],
) -> RunnableLambda:
    """Wrap async node so both sync graph.invoke() and async await graph.ainvoke() work."""

    def _sync_wrapper(state: AgentState) -> dict[str, Any]:
        try:
            asyncio.get_running_loop()
            # Already inside a running loop (Celery eventlet/gevent, ASGI, etc.) —
            # run in a fresh thread so asyncio.run() gets its own clean loop.
            import concurrent.futures
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                return pool.submit(asyncio.run, async_fn(state)).result()
        except RuntimeError:
            return asyncio.run(async_fn(state))

    return RunnableLambda(func=_sync_wrapper, afunc=async_fn)


def _make_router(next_node: str):
    def _route(state: AgentState) -> str:
        if state.get("should_fail"):
            return "handle_failure"
        return next_node

    return _route


def build_agent_graph():
    """Build and compile the Sprints 3-6 A1-A9 multi-agent LangGraph pipeline."""
    graph = StateGraph(AgentState)

    for node_name, node_fn in PIPELINE_SEQUENCE:
        graph.add_node(node_name, _make_dual_runnable(node_fn))

    graph.add_node("save_result", _make_dual_runnable(save_result_node))
    graph.add_node("handle_failure", _make_dual_runnable(handle_failure_node))

    graph.add_edge(START, "discovery")

    for idx, (node_name, _) in enumerate(PIPELINE_SEQUENCE):
        next_node = (
            PIPELINE_SEQUENCE[idx + 1][0]
            if idx + 1 < len(PIPELINE_SEQUENCE)
            else "save_result"
        )
        graph.add_conditional_edges(
            node_name,
            _make_router(next_node),
            {
                next_node: next_node,
                "handle_failure": "handle_failure",
            },
        )

    graph.add_edge("save_result", END)
    graph.add_edge("handle_failure", END)

    return graph.compile()
