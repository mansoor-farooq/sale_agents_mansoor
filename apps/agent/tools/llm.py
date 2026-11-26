from __future__ import annotations

import structlog

from config import settings
from tools.rate_limiter import RateLimiter

logger = structlog.get_logger()


class LLMClient:
    """Evidence-grounded LangChain LLM wrapper with deterministic offline fallback."""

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
        if self.provider == "openai" and settings.OPENAI_API_KEY.strip():
            from langchain_openai import ChatOpenAI

            return ChatOpenAI(
                model="gpt-4o-mini",
                api_key=settings.OPENAI_API_KEY,
                temperature=0.1,
            )
        if settings.ANTHROPIC_API_KEY.strip():
            from langchain_anthropic import ChatAnthropic

            return ChatAnthropic(
                model="claude-3-5-haiku-latest",
                api_key=settings.ANTHROPIC_API_KEY,
                temperature=0.1,
            )
        if settings.OPENAI_API_KEY.strip():
            from langchain_openai import ChatOpenAI

            return ChatOpenAI(
                model="gpt-4o-mini",
                api_key=settings.OPENAI_API_KEY,
                temperature=0.1,
            )
        return None

    async def acomplete(
        self,
        system_prompt: str,
        user_prompt: str,
        evidence_items: list[str] | None = None,
    ) -> str:
        """Generate an evidence-grounded completion; never fabricates when evidence/keys are absent."""
        cleaned_evidence = [e.strip() for e in (evidence_items or []) if e and e.strip()]
        if evidence_items is not None and not cleaned_evidence:
            return "Insufficient evidence to generate analysis."

        model = self._build_chat_model()
        if model is None:
            if not cleaned_evidence:
                return "Insufficient evidence to generate analysis."
            joined = "; ".join(cleaned_evidence[:3])
            return f"Based strictly on observed evidence: {joined}."

        try:
            await self.rate_limiter.acquire("llm", settings.LLM_REQUESTS_PER_MINUTE)
            from langchain_core.messages import HumanMessage, SystemMessage

            response = await model.ainvoke(
                [
                    SystemMessage(content=system_prompt),
                    HumanMessage(content=user_prompt),
                ]
            )
            content = getattr(response, "content", "")
            if isinstance(content, list):
                content = " ".join(str(part) for part in content)
            return str(content).strip() or "Insufficient evidence to generate analysis."
        except Exception as exc:
            logger.warning("llm_acomplete_fallback", error=str(exc))
            if not cleaned_evidence:
                return "Insufficient evidence to generate analysis."
            joined = "; ".join(cleaned_evidence[:3])
            return f"Based strictly on observed evidence: {joined}."
