from __future__ import annotations

from datetime import datetime, time as datetime_time, timedelta, timezone
import json
from typing import Any, Iterable
import re
from urllib.parse import urlparse
import uuid

import structlog

from config import settings
from tools.page_facts import EMAIL_REGEX, PHONE_REGEX
from tools.rate_limiter import RateLimiter
from tools.provider_policy import guard
from tools.run_context import ProviderStatus, record_call

logger = structlog.get_logger()

_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"


def _is_external_custom_base_url(base_url: str) -> bool:
    cleaned = base_url.strip()
    if not cleaned:
        return False
    host = (urlparse(cleaned).hostname or "").lower()
    return bool(host) and host not in _LOCAL_HOSTS


def redact_pii(text: str, person_names: Iterable[str] | None = None) -> str:
    """Strip emails, phone numbers, and known person names before external free-tier LLM calls."""
    redacted = EMAIL_REGEX.sub("[EMAIL]", text)
    redacted = PHONE_REGEX.sub("[PHONE]", redacted)
    for name in sorted({str(n).strip() for n in (person_names or []) if str(n).strip()}, key=len, reverse=True):
        redacted = re.sub(rf"\b{re.escape(name)}\b", "[PERSON]", redacted, flags=re.IGNORECASE)
    return redacted


class GeminiQuotaCounter:
    """Redis-backed provider-account daily and per-minute reservation counter."""

    _RESERVE_SCRIPT = """
local daily = tonumber(redis.call('GET', KEYS[1]) or '0')
if daily >= tonumber(ARGV[1]) then return 1 end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', tonumber(ARGV[5]) - 60000)
local rpm = tonumber(redis.call('ZCARD', KEYS[2]) or '0')
if rpm >= tonumber(ARGV[2]) then return 2 end
daily = redis.call('INCR', KEYS[1])
if daily == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3])) end
redis.call('ZADD', KEYS[2], tonumber(ARGV[5]), ARGV[6])
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[4]))
return 0
"""

    def __init__(self, redis_url: str | None = None, client: Any | None = None) -> None:
        self.redis_url = settings.REDIS_URL if redis_url is None else redis_url
        self._client = client
        self._checked = client is not None

    async def _get_client(self):
        if not self.redis_url:
            raise RuntimeError("quota store is not configured")
        if self._client is None:
            import redis.asyncio as aioredis

            self._client = aioredis.from_url(
                self.redis_url,
                decode_responses=True,
                socket_connect_timeout=0.4,
                socket_timeout=0.4,
            )
        if not self._checked:
            await self._client.ping()
            self._checked = True
        return self._client

    async def reserve(self, daily_cap: int, rpm_limit: int, *, now: datetime | None = None) -> str:
        if daily_cap <= 0:
            return "CAP_DISABLED"
        if rpm_limit <= 0:
            return "RPM_DISABLED"
        now = now or datetime.now(timezone.utc)
        if now.tzinfo is None:
            raise ValueError("quota timestamp must include a timezone")
        now = now.astimezone(timezone.utc)
        day_key = f"infa:gemini:{{quota}}:daily:{now:%Y%m%d}"
        minute_key = f"infa:gemini:{{quota}}:rpm:{now:%Y%m%d}"
        midnight = datetime.combine(now.date() + timedelta(days=1), datetime_time.min, tzinfo=timezone.utc)
        day_ttl = max(1, int((midnight - now).total_seconds()))
        client = await self._get_client()
        result = await client.eval(
            self._RESERVE_SCRIPT, 2, day_key, minute_key,
            daily_cap, rpm_limit, day_ttl, 120, int(now.timestamp() * 1000), uuid.uuid4().hex,
        )
        return {0: "RESERVED", 1: "CAP_REACHED", 2: "RPM_LIMIT"}.get(int(result), "STORE_ERROR")


_DEFAULT_GEMINI_QUOTA_COUNTER = GeminiQuotaCounter()


class LLMClient:
    """LangChain wrapper that returns model text or nothing."""

    def __init__(
        self,
        provider: str | None = None,
        rate_limiter: RateLimiter | None = None,
        gemini_quota_counter: GeminiQuotaCounter | None = None,
    ) -> None:
        self.provider = (provider or settings.LLM_PROVIDER or "anthropic").lower()
        self.rate_limiter = rate_limiter or RateLimiter()
        self.gemini_quota_counter = (gemini_quota_counter if gemini_quota_counter is not None
                                     else _DEFAULT_GEMINI_QUOTA_COUNTER)

    @property
    def is_configured(self) -> bool:
        if self.provider == "gemini":
            return bool(settings.GEMINI_API_KEY.strip() or settings.FALLBACK_LLM_API_KEY.strip())
        if self.provider == "openai":
            return bool(settings.OPENAI_API_KEY.strip() or settings.FALLBACK_LLM_API_KEY.strip())
        return bool(
            settings.ANTHROPIC_API_KEY.strip()
            or settings.OPENAI_API_KEY.strip()
            or settings.FALLBACK_LLM_API_KEY.strip()
        )

    def _resolve_chat_provider(self) -> str | None:
        if self.provider == "gemini":
            return "gemini" if settings.GEMINI_API_KEY.strip() else None

        use_openai = bool(settings.OPENAI_API_KEY.strip()) and (
            self.provider == "openai" or not settings.ANTHROPIC_API_KEY.strip()
        )
        if use_openai:
            return "openai"
        if settings.ANTHROPIC_API_KEY.strip():
            return "anthropic"
        return None

    def _build_chat_model(self):
        provider = self._resolve_chat_provider()
        if provider == "gemini":
            gemini_key = settings.GEMINI_API_KEY.strip()
            from langchain_openai import ChatOpenAI

            return ChatOpenAI(
                model=settings.GEMINI_MODEL,
                api_key=gemini_key,
                base_url=_GEMINI_OPENAI_BASE_URL,
                temperature=0.1,
            )

        if provider == "openai":
            from langchain_openai import ChatOpenAI

            kwargs: dict[str, Any] = {
                "model": settings.OPENAI_MODEL,
                "api_key": settings.OPENAI_API_KEY,
                "temperature": 0.1,
            }
            if settings.OPENAI_BASE_URL.strip():
                kwargs["base_url"] = settings.OPENAI_BASE_URL.strip()
            return ChatOpenAI(**kwargs)
        if provider == "anthropic":
            from langchain_anthropic import ChatAnthropic

            # No temperature: current Claude models reject non-default sampling values.
            # Thinking counts against max_tokens, so leave room beyond the short reply.
            return ChatAnthropic(
                model=settings.ANTHROPIC_MODEL,
                api_key=settings.ANTHROPIC_API_KEY,
                max_tokens=4096,
            )
        return None

    def _build_chat_model_with_provider(self) -> tuple[Any, str | None]:
        provider = self._resolve_chat_provider()
        model = self._build_chat_model()
        if model is None:
            return None, None
        return model, provider or self.provider

    def _build_fallback_chat_model(self):
        fallback_key = settings.FALLBACK_LLM_API_KEY.strip()
        if not fallback_key:
            return None
        from langchain_openai import ChatOpenAI

        kwargs: dict[str, Any] = {
            "model": settings.FALLBACK_LLM_MODEL,
            "api_key": fallback_key,
            "temperature": 0.1,
        }
        if settings.FALLBACK_LLM_BASE_URL.strip():
            kwargs["base_url"] = settings.FALLBACK_LLM_BASE_URL.strip()
        return ChatOpenAI(**kwargs)

    @staticmethod
    def _reply_text(content: Any) -> str:
        """Return only the answer text; thinking and other blocks never reach users."""
        if isinstance(content, str):
            return content.strip()
        parts = [
            part if isinstance(part, str) else str(part.get("text", ""))
            for part in content or []
            if isinstance(part, str) or (isinstance(part, dict) and part.get("type") == "text")
        ]
        return " ".join(parts).strip()

    async def _invoke_model(
        self,
        model: Any,
        system_prompt: str,
        user_prompt: str,
        *,
        base_url: str,
        provider_label: str,
        person_names: Iterable[str] | None = None,
    ) -> str | None:
        safe_user_prompt = (
            redact_pii(user_prompt, person_names=person_names)
            if _is_external_custom_base_url(base_url)
            else user_prompt
        )
        try:
            from langchain_core.messages import HumanMessage, SystemMessage

            messages = [
                SystemMessage(content=system_prompt),
                HumanMessage(content=safe_user_prompt),
            ]
            if not guard(provider_label, "llm_generation"):
                return None
            await self.rate_limiter.acquire("llm", settings.LLM_REQUESTS_PER_MINUTE)
            response = await model.ainvoke(
                messages
            )
        except Exception as exc:
            logger.warning("llm_generation_failed", provider=provider_label, error=str(exc))
            return None

        metadata = getattr(response, "response_metadata", None) or {}
        stop_reason = metadata.get("stop_reason") or metadata.get("finish_reason")
        if stop_reason in {"refusal", "max_tokens", "length", "content_filter"}:
            logger.warning("llm_reply_incomplete", provider=provider_label, stop_reason=stop_reason)
            return None
        return self._reply_text(getattr(response, "content", "")) or None

    async def agenerate(
        self,
        system_prompt: str,
        user_prompt: str,
        evidence_items: list[str] | None = None,
        person_names: Iterable[str] | None = None,
    ) -> str | None:
        """Return model-written text, or None when no complete reply was produced.

        There is no template fallback: callers must say that nothing was generated.
        """
        if self.provider == "gemini":
            guard("gemini", "llm_generation")
            return None
        if evidence_items is not None and not any(item and item.strip() for item in evidence_items):
            return None

        model, provider_label = self._build_chat_model_with_provider()
        if model is not None:
            provider_label = provider_label or self.provider
            reply = await self._invoke_model(
                model,
                system_prompt,
                user_prompt,
                base_url=(
                    _GEMINI_OPENAI_BASE_URL
                    if provider_label == "gemini"
                    else settings.OPENAI_BASE_URL if provider_label == "openai" else ""
                ),
                provider_label=provider_label,
                person_names=person_names,
            )
            if reply is not None:
                return reply

        fallback_model = self._build_fallback_chat_model()
        if fallback_model is not None:
            logger.info("llm_using_fallback", primary=self.provider, fallback_model=settings.FALLBACK_LLM_MODEL)
            return await self._invoke_model(
                fallback_model,
                system_prompt,
                user_prompt,
                base_url=settings.FALLBACK_LLM_BASE_URL,
                provider_label="fallback_openai_compat",
                person_names=person_names,
            )

        if model is None:
            logger.warning("llm_not_configured", provider=self.provider)
        return None

    async def validate_evidence_payload(self, payload: list[dict[str, str]]) -> dict[str, Any]:
        """Use Gemini only for bounded, final evidence review; never use generic fallback."""
        capability = "final_evidence_validation"
        if self.provider != "gemini":
            record_call(self.provider, capability, ProviderStatus.BLOCKED, "gemini_only_validator")
            return {"status": "BLOCKED", "reason": "gemini_only_validator", "verdicts": {}}
        if not guard("gemini", capability):
            return {"status": "BLOCKED", "reason": "quota_or_rpm_disabled", "verdicts": {}}
        if not settings.GEMINI_API_KEY.strip():
            record_call("gemini", capability, ProviderStatus.NOT_CONFIGURED, "gemini_key_not_configured")
            return {"status": "NOT_CONFIGURED", "reason": "gemini_key_not_configured", "verdicts": {}}
        try:
            model = self._build_chat_model()
        except Exception:
            record_call("gemini", capability, ProviderStatus.ERROR, "gemini_model_initialization_failed")
            return {"status": "ERROR", "reason": "gemini_model_initialization_failed", "verdicts": {}}
        if model is None or self._resolve_chat_provider() != "gemini":
            record_call("gemini", capability, ProviderStatus.NOT_CONFIGURED, "gemini_model_unavailable")
            return {"status": "NOT_CONFIGURED", "reason": "gemini_model_unavailable", "verdicts": {}}
        claim_ids = [item.get("claim_id") if isinstance(item, dict) else None for item in payload]
        allowed_payload_keys = {"claim_id", "field", "value", "quoted_excerpt", "bounded_source_context"}
        supported_fields = {
            "company.name", "company.entity_type", "company.city", "company.operating_city",
            "company.address", "company.industry", "company.business_type", "company.employees",
            "company.operation", "company.email", "company.phone", "person.role", "person.email",
            "person.phone", "signal.expansion",
        }
        valid_payload = all(
            isinstance(item, dict) and set(item) == allowed_payload_keys
            and all(isinstance(item.get(key), str) for key in allowed_payload_keys)
            and item.get("field") in supported_fields
            and 0 < len(item["quoted_excerpt"]) <= 2000
            and len(item["bounded_source_context"]) <= 2000
            and item["quoted_excerpt"] in item["bounded_source_context"]
            and item["value"] and item["value"].casefold() in item["quoted_excerpt"].casefold()
            for item in payload
        )
        if (not payload or not valid_payload
                or any(not isinstance(claim_id, str) or not claim_id for claim_id in claim_ids)
                or len(set(claim_ids)) != len(claim_ids)):
            record_call("gemini", capability, ProviderStatus.BLOCKED, "invalid_validator_payload")
            return {"status": "BLOCKED", "reason": "invalid_validator_payload", "verdicts": {}}
        system_prompt = (
            "You are a final evidence validator. Use only the supplied quoted excerpt and bounded source context. "
            "Do not use web search, tools, prior knowledge, or facts outside that text. "
            "Return one strict JSON object mapping every supplied claim_id to exactly one of "
            "SUPPORTED, UNSUPPORTED, or UNCLEAR. Do not add keys or prose."
        )
        try:
            from langchain_core.messages import HumanMessage, SystemMessage
            messages = [
                SystemMessage(content=system_prompt),
                HumanMessage(content=json.dumps({"claims": payload}, ensure_ascii=False)),
            ]
        except Exception:
            record_call("gemini", capability, ProviderStatus.ERROR, "validator_message_build_failed")
            return {"status": "ERROR", "reason": "validator_message_build_failed", "verdicts": {}}

        try:
            reservation = await self.gemini_quota_counter.reserve(
                settings.GEMINI_DAILY_CALL_CAP,
                settings.GEMINI_RPM,
            )
        except Exception:
            record_call("gemini", capability, ProviderStatus.BLOCKED, "quota_unavailable")
            return {"status": "QUOTA_UNAVAILABLE", "reason": "quota_unavailable", "verdicts": {}}
        if reservation != "RESERVED":
            reasons = {
                "CAP_DISABLED": "daily_cap_zero",
                "RPM_DISABLED": "rpm_zero",
                "CAP_REACHED": "daily_cap_reached",
                "RPM_LIMIT": "rpm_limit_reached",
            }
            reason = reasons.get(reservation, "quota_unavailable")
            record_call("gemini", capability, ProviderStatus.BLOCKED, reason)
            status = "QUOTA_UNAVAILABLE" if reservation == "STORE_ERROR" else "BLOCKED"
            return {"status": status, "reason": reason, "verdicts": {}}

        # Recheck policy after the persistent reservation and directly before network I/O.
        if not guard("gemini", capability):
            return {"status": "BLOCKED", "reason": "quota_or_rpm_disabled", "verdicts": {}}
        try:
            response = await model.ainvoke(messages)
        except Exception:
            record_call("gemini", capability, ProviderStatus.ERROR, "gemini_validation_call_failed")
            return {"status": "ERROR", "reason": "gemini_validation_call_failed", "verdicts": {}}

        metadata = getattr(response, "response_metadata", None) or {}
        stop_reason = metadata.get("stop_reason") or metadata.get("finish_reason")
        if stop_reason in {"refusal", "max_tokens", "length", "content_filter"}:
            record_call("gemini", capability, ProviderStatus.ERROR, "incomplete_validator_response")
            return {"status": "ERROR", "reason": "incomplete_validator_response", "verdicts": {}}
        content = self._reply_text(getattr(response, "content", ""))
        try:
            def object_without_duplicate_keys(pairs):
                result = {}
                for key, value in pairs:
                    if key in result:
                        raise ValueError("duplicate JSON key")
                    result[key] = value
                return result

            decoded = json.loads(content, object_pairs_hook=object_without_duplicate_keys)
            valid_values = {"SUPPORTED", "UNSUPPORTED", "UNCLEAR"}
            valid = (isinstance(decoded, dict) and set(decoded) == set(claim_ids)
                     and all(isinstance(value, str) and value in valid_values for value in decoded.values()))
        except (ValueError, TypeError):
            valid, decoded = False, {}
        if not valid:
            record_call("gemini", capability, ProviderStatus.ERROR, "invalid_structured_validator_response")
            return {"status": "ERROR", "reason": "invalid_structured_validator_response", "verdicts": {}}
        record_call("gemini", capability, ProviderStatus.OK)
        return {"status": "OK", "reason": None, "verdicts": decoded}
