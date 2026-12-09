from __future__ import annotations

from typing import Any, Iterable
import re
from urllib.parse import urlparse

import structlog

from config import settings
from tools.page_facts import EMAIL_REGEX, PHONE_REGEX
from tools.rate_limiter import RateLimiter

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


class LLMClient:
    """LangChain wrapper that returns model text or nothing."""

    def __init__(
        self,
        provider: str | None = None,
        rate_limiter: RateLimiter | None = None,
    ) -> None:
        self.provider = (provider or settings.LLM_PROVIDER or "anthropic").lower()
        self.rate_limiter = rate_limiter or RateLimiter()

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

    def _build_chat_model(self):
        if self.provider == "gemini":
            gemini_key = settings.GEMINI_API_KEY.strip()
            if not gemini_key:
                return None
            from langchain_openai import ChatOpenAI

            return ChatOpenAI(
                model=settings.GEMINI_MODEL,
                api_key=gemini_key,
                base_url=_GEMINI_OPENAI_BASE_URL,
                temperature=0.1,
            )

        use_openai = bool(settings.OPENAI_API_KEY.strip()) and (
            self.provider == "openai" or not settings.ANTHROPIC_API_KEY.strip()
        )
        if use_openai:
            from langchain_openai import ChatOpenAI

            kwargs: dict[str, Any] = {
                "model": settings.OPENAI_MODEL,
                "api_key": settings.OPENAI_API_KEY,
                "temperature": 0.1,
            }
            if settings.OPENAI_BASE_URL.strip():
                kwargs["base_url"] = settings.OPENAI_BASE_URL.strip()
            return ChatOpenAI(**kwargs)
        if settings.ANTHROPIC_API_KEY.strip():
            from langchain_anthropic import ChatAnthropic

            # No temperature: current Claude models reject non-default sampling values.
            # Thinking counts against max_tokens, so leave room beyond the short reply.
            return ChatAnthropic(
                model=settings.ANTHROPIC_MODEL,
                api_key=settings.ANTHROPIC_API_KEY,
                max_tokens=4096,
            )
        return None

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
            await self.rate_limiter.acquire("llm", settings.LLM_REQUESTS_PER_MINUTE)
            from langchain_core.messages import HumanMessage, SystemMessage

            response = await model.ainvoke(
                [
                    SystemMessage(content=system_prompt),
                    HumanMessage(content=safe_user_prompt),
                ]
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
        if evidence_items is not None and not any(item and item.strip() for item in evidence_items):
            return None

        model = self._build_chat_model()
        if model is not None:
            reply = await self._invoke_model(
                model,
                system_prompt,
                user_prompt,
                base_url=(
                    _GEMINI_OPENAI_BASE_URL
                    if self.provider == "gemini"
                    else settings.OPENAI_BASE_URL
                ),
                provider_label=self.provider,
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
