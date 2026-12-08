from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

import structlog

from config import settings
from tools.page_facts import EMAIL_REGEX, PHONE_REGEX
from tools.rate_limiter import RateLimiter

logger = structlog.get_logger()

_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


def _is_external_custom_base_url(base_url: str) -> bool:
    cleaned = base_url.strip()
    if not cleaned:
        return False
    host = (urlparse(cleaned).hostname or "").lower()
    return bool(host) and host not in _LOCAL_HOSTS


def redact_pii(text: str) -> str:
    """Strip emails and phone numbers before sending prompts to free/external custom LLM endpoints."""
    redacted = EMAIL_REGEX.sub("[EMAIL]", text)
    return PHONE_REGEX.sub("[PHONE]", redacted)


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
        if self.provider == "openai":
            return bool(settings.OPENAI_API_KEY.strip())
        return bool(settings.ANTHROPIC_API_KEY.strip()) or bool(settings.OPENAI_API_KEY.strip())

    def _build_chat_model(self):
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

    async def agenerate(
        self,
        system_prompt: str,
        user_prompt: str,
        evidence_items: list[str] | None = None,
    ) -> str | None:
        """Return model-written text, or None when no complete reply was produced.

        There is no template fallback: callers must say that nothing was generated.
        """
        if evidence_items is not None and not any(item and item.strip() for item in evidence_items):
            return None

        model = self._build_chat_model()
        if model is None:
            logger.warning("llm_not_configured", provider=self.provider)
            return None

        safe_user_prompt = (
            redact_pii(user_prompt)
            if _is_external_custom_base_url(settings.OPENAI_BASE_URL)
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
            logger.warning("llm_generation_failed", provider=self.provider, error=str(exc))
            return None

        metadata = getattr(response, "response_metadata", None) or {}
        stop_reason = metadata.get("stop_reason") or metadata.get("finish_reason")
        if stop_reason in {"refusal", "max_tokens", "length", "content_filter"}:
            logger.warning("llm_reply_incomplete", provider=self.provider, stop_reason=stop_reason)
            return None
        return self._reply_text(getattr(response, "content", "")) or None
