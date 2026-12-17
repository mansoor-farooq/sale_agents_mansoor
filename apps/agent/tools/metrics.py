"""Prometheus counters for the agent service.

Labels are deliberately low-cardinality (execution mode, event name, channel):
never label by orgId, campaignId or company, those are unbounded. Per-tenant
detail belongs in structured logs, which already carry org_id and campaign_id.
"""

from __future__ import annotations

from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, Counter, Gauge, Histogram, generate_latest

# Dedicated registry: no default process/platform collectors, and no duplicate
# registration errors if a module is imported twice (tests, reloads).
REGISTRY = CollectorRegistry()

DISPATCH_TOTAL = Counter(
    "infa_dispatch_total",
    "Campaign dispatch requests accepted, by execution mode.",
    ["execution_mode"],
    registry=REGISTRY,
)
PROGRESS_EVENTS_TOTAL = Counter(
    "infa_progress_events_total",
    "Progress events the agent tried to publish, by event name.",
    ["event"],
    registry=REGISTRY,
)
PROGRESS_PUBLISH_FAILURES_TOTAL = Counter(
    "infa_progress_publish_failures_total",
    "Progress publishes that failed, by channel (redis or api_callback).",
    ["channel"],
    registry=REGISTRY,
)
CELERY_QUEUE_DEPTH = Gauge(
    "infa_celery_queue_depth",
    "Tasks waiting in the Celery broker queue. Absent when the broker is unreachable.",
    ["queue"],
    registry=REGISTRY,
)


CELERY_TASK_DURATION_SECONDS = Histogram(
    "infa_celery_task_duration_seconds",
    "Celery task wall time, by task name and outcome (success or failure).",
    ["task", "outcome"],
    buckets=(1, 5, 15, 30, 60, 120, 300, 600, 1800, 3600),
    registry=REGISTRY,
)
CELERY_TASK_FAILURES_TOTAL = Counter(
    "infa_celery_task_failures_total",
    "Celery tasks that raised, by task name.",
    ["task"],
    registry=REGISTRY,
)
CELERY_TASK_RETRIES_TOTAL = Counter(
    "infa_celery_task_retries_total",
    "Celery task retries, by task name.",
    ["task"],
    registry=REGISTRY,
)


def set_queue_depth(queue: str, depth: int | None) -> None:
    """Record the queue depth, or drop the sample when it cannot be read."""
    if depth is None:
        CELERY_QUEUE_DEPTH.clear()
    else:
        CELERY_QUEUE_DEPTH.labels(queue).set(depth)


def render() -> tuple[bytes, str]:
    """Return the exposition body and its content type."""
    return generate_latest(REGISTRY), CONTENT_TYPE_LATEST
