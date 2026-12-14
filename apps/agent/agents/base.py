from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import random
import time
from typing import Any

import structlog

from models.enums import AgentStage, JobStatus


@dataclass
class RetryMetadata:
    """Tracks retry attempts and error diagnostics for an agent run."""

    max_retries: int = 3
    retry_delay_seconds: float = 0.5
    attempts: int = 0
    last_error: str | None = None
    retry_history: list[dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "max_retries": self.max_retries,
            "retry_delay_seconds": self.retry_delay_seconds,
            "attempts": self.attempts,
            "last_error": self.last_error,
            "retry_history": list(self.retry_history),
        }


class BaseAgent:
    """Base class for pipeline agents with structured logging and exponential-backoff retry."""

    name: str = "base_agent"
    stage: AgentStage = AgentStage.DISCOVERY

    def __init__(
        self,
        name: str | None = None,
        stage: AgentStage | None = None,
        max_retries: int = 3,
        retry_delay_seconds: float = 0.25,
    ) -> None:
        if name is not None:
            self.name = name
        if stage is not None:
            self.stage = stage
        self.max_retries = max_retries
        self.retry_delay_seconds = retry_delay_seconds
        self.logger = structlog.get_logger().bind(
            agent=self.name,
            stage=self.stage.value,
        )

    def _execute(self, state: dict[str, Any]) -> dict[str, Any]:
        return {}

    async def _aexecute(self, state: dict[str, Any]) -> dict[str, Any]:
        return self._execute(state)

    def _build_failure_update(self, state: dict[str, Any], retry_meta: RetryMetadata) -> dict[str, Any]:
        errors = list(state.get("errors") or [])
        errors.append(
            {
                "agent": self.name,
                "stage": self.stage.value,
                "error": retry_meta.last_error or "Unknown agent failure",
                "attempts": retry_meta.attempts,
                "status": JobStatus.FAILED_REVIEW_REQUIRED.value,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )
        existing_meta = dict(state.get("retry_metadata") or {})
        existing_meta[self.name] = retry_meta.to_dict()
        stage_results = dict(state.get("stage_results") or {})
        stage_results[self.name] = {
            "stage": self.stage.value,
            "status": JobStatus.FAILED_REVIEW_REQUIRED.value,
            "attempts": retry_meta.attempts,
            "error": retry_meta.last_error,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return {
            "status": JobStatus.FAILED_REVIEW_REQUIRED.value,
            "stage_results": stage_results,
            "errors": errors,
            "retry_metadata": existing_meta,
            "should_fail": True,
            "failed_review_required": True,
        }

    def run(self, state: dict[str, Any]) -> dict[str, Any]:
        retry_meta = RetryMetadata(
            max_retries=self.max_retries,
            retry_delay_seconds=self.retry_delay_seconds,
        )
        campaign_id = state.get("campaign_id")

        for attempt in range(1, self.max_retries + 1):
            retry_meta.attempts = attempt
            try:
                self.logger.info("agent_stage_started", campaign_id=campaign_id, attempt=attempt)
                result = self._execute(state)
                self.logger.info("agent_stage_completed", campaign_id=campaign_id, attempt=attempt)
                existing_meta = dict(state.get("retry_metadata") or {})
                existing_meta[self.name] = retry_meta.to_dict()
                result["retry_metadata"] = existing_meta
                return result
            except Exception as exc:
                error_msg = str(exc)
                retry_meta.last_error = error_msg
                retry_meta.retry_history.append(
                    {
                        "attempt": attempt,
                        "error": error_msg,
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    }
                )
                self.logger.warning(
                    "agent_stage_attempt_failed",
                    campaign_id=campaign_id,
                    attempt=attempt,
                    max_retries=self.max_retries,
                    error=error_msg,
                )
                if attempt < self.max_retries and self.retry_delay_seconds > 0:
                    time.sleep(self.retry_delay_seconds * (2 ** (attempt - 1)) * random.uniform(0.75, 1.25))

        return self._build_failure_update(state, retry_meta)

    async def arun(self, state: dict[str, Any]) -> dict[str, Any]:
        retry_meta = RetryMetadata(
            max_retries=self.max_retries,
            retry_delay_seconds=self.retry_delay_seconds,
        )
        campaign_id = state.get("campaign_id")

        for attempt in range(1, self.max_retries + 1):
            retry_meta.attempts = attempt
            try:
                self.logger.info("agent_stage_started", campaign_id=campaign_id, attempt=attempt)
                result = await self._aexecute(state)
                self.logger.info("agent_stage_completed", campaign_id=campaign_id, attempt=attempt)
                existing_meta = dict(state.get("retry_metadata") or {})
                existing_meta[self.name] = retry_meta.to_dict()
                result["retry_metadata"] = existing_meta
                return result
            except Exception as exc:
                error_msg = str(exc)
                retry_meta.last_error = error_msg
                retry_meta.retry_history.append(
                    {
                        "attempt": attempt,
                        "error": error_msg,
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    }
                )
                self.logger.warning(
                    "agent_stage_attempt_failed",
                    campaign_id=campaign_id,
                    attempt=attempt,
                    max_retries=self.max_retries,
                    error=error_msg,
                )
                if attempt < self.max_retries and self.retry_delay_seconds > 0:
                    await asyncio.sleep(self.retry_delay_seconds * (2 ** (attempt - 1)) * random.uniform(0.75, 1.25))

        return self._build_failure_update(state, retry_meta)
