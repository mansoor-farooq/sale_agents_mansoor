"""Step 0 observability for the Celery worker: task id in logs, duration/retry/failure metrics."""

import importlib
from types import SimpleNamespace

from celery.signals import task_retry
import pytest
from structlog.testing import capture_logs

from tools import metrics

# `workers/__init__.py` re-exports the Celery object under the module's own name,
# so `from workers import celery_app` would return the app, not the module.
worker = importlib.import_module("workers.celery_app")


def _sample(name: str, labels: dict[str, str]) -> float:
    return metrics.REGISTRY.get_sample_value(name, labels) or 0.0


class _Graph:
    def __init__(self, result=None, error: Exception | None = None):
        self._result, self._error = result or {}, error

    async def ainvoke(self, _state):
        if self._error:
            raise self._error
        return self._result


@pytest.fixture
def eager():
    conf = worker.celery_app.conf
    previous = (conf.task_always_eager, conf.task_eager_propagates)
    conf.task_always_eager, conf.task_eager_propagates = True, False
    yield
    conf.task_always_eager, conf.task_eager_propagates = previous


def test_successful_task_records_duration_and_logs_task_id(monkeypatch, eager):
    monkeypatch.setattr(worker, "build_agent_graph", lambda: _Graph({"status": "COMPLETED", "scored_leads": []}))
    labels = {"task": "run_company_research", "outcome": "success"}
    before = _sample("infa_celery_task_duration_seconds_count", labels)

    with capture_logs() as logs:
        result = worker.run_company_research.apply(args=("co_1", "org_1"), task_id="task-abc")

    assert result.successful()
    assert _sample("infa_celery_task_duration_seconds_count", labels) == before + 1
    started = [entry for entry in logs if entry["event"] == "celery_task_started"]
    assert started and started[0]["task_id"] == "task-abc"
    assert started[0]["org_id"] == "org_1" and started[0]["company_id"] == "co_1"
    finished = [entry for entry in logs if entry["event"] == "celery_task_finished"]
    assert finished and finished[0]["task_id"] == "task-abc" and finished[0]["outcome"] == "success"
    assert finished[0]["duration_seconds"] >= 0


def test_failed_task_is_counted_and_logged_with_task_id(monkeypatch, eager):
    monkeypatch.setattr(worker, "build_agent_graph", lambda: _Graph(error=RuntimeError("boom")))
    failures = {"task": "run_campaign_pipeline"}
    duration = {"task": "run_campaign_pipeline", "outcome": "failure"}
    failures_before = _sample("infa_celery_task_failures_total", failures)
    duration_before = _sample("infa_celery_task_duration_seconds_count", duration)

    with capture_logs() as logs:
        result = worker.run_campaign_pipeline.apply(args=("camp_1", "org_1", "GEOGRAPHIC"), task_id="task-fail")

    assert result.failed()
    assert _sample("infa_celery_task_failures_total", failures) == failures_before + 1
    assert _sample("infa_celery_task_duration_seconds_count", duration) == duration_before + 1
    failed = [entry for entry in logs if entry["event"] == "celery_task_failed"]
    assert failed and failed[0]["task_id"] == "task-fail" and failed[0]["campaign_id"] == "camp_1"


def test_retry_signal_is_counted():
    labels = {"task": "run_campaign_pipeline"}
    before = _sample("infa_celery_task_retries_total", labels)
    request = SimpleNamespace(id="task-retry", task="workers.celery_app.run_campaign_pipeline")

    task_retry.send(sender=worker.run_campaign_pipeline, request=request, reason="redis blip", einfo=None)

    assert _sample("infa_celery_task_retries_total", labels) == before + 1


def test_task_metrics_do_not_use_unbounded_labels(monkeypatch, eager):
    monkeypatch.setattr(worker, "build_agent_graph", lambda: _Graph({"status": "COMPLETED"}))
    worker.run_company_research.apply(args=("co_unbounded", "org_unbounded"), task_id="task-unbounded")

    body = metrics.render()[0].decode()
    assert "co_unbounded" not in body and "org_unbounded" not in body and "task-unbounded" not in body
