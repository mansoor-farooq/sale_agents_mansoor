import asyncio

from agents.a9_sales_intel import SalesIntelligenceAgent
from config import settings
from tools.llm import LLMClient


class _Reply:
    def __init__(self, content, stop_reason="end_turn"):
        self.content = content
        self.response_metadata = {"stop_reason": stop_reason}


class _Model:
    def __init__(self, reply):
        self.reply = reply

    async def ainvoke(self, messages):
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply


def _generate(monkeypatch, reply):
    client = LLMClient(provider="anthropic")
    monkeypatch.setattr(client, "_build_chat_model", lambda: _Model(reply))
    return asyncio.run(client.agenerate("system", "user", ["fact"]))


def test_anthropic_request_uses_configured_model_without_sampling_parameters(monkeypatch):
    monkeypatch.setattr(settings, "ANTHROPIC_API_KEY", "test-only-value")
    model = LLMClient(provider="anthropic")._build_chat_model()
    payload = model._get_request_payload("hello")

    assert payload["model"] == "claude-haiku-5-5"
    assert not {"temperature", "top_p", "top_k"} & set(payload)


def test_only_text_blocks_reach_the_pitch(monkeypatch):
    content = [{"type": "thinking", "thinking": "private"}, {"type": "text", "text": "Hello."}]
    assert _generate(monkeypatch, _Reply(content)) == "Hello."


def test_failure_refusal_or_truncation_produce_no_text(monkeypatch):
    assert _generate(monkeypatch, RuntimeError("404 model not found")) is None
    assert _generate(monkeypatch, _Reply("Half a", stop_reason="max_tokens")) is None
    assert _generate(monkeypatch, _Reply([], stop_reason="refusal")) is None


def test_missing_model_is_not_presented_as_a_grounded_pitch():
    intel = asyncio.run(
        SalesIntelligenceAgent().generate_for_company(
            {"name": "Example Co"},
            {"primary_service": "WMS"},
            [],
            [{"signal": "Observed fact", "source_url": "https://example.test"}],
        )
    )

    assert intel.grounded_in_evidence is False
    assert intel.recommendedOpeningPitch.startswith("Pitch not generated")


def test_openai_custom_base_url_is_forwarded(monkeypatch):
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "test-only-key")
    monkeypatch.setattr(settings, "OPENAI_MODEL", "gemini-2.5-flash")
    monkeypatch.setattr(
        settings,
        "OPENAI_BASE_URL",
        "https://generativelanguage.googleapis.com/v1beta/openai/",
    )
    model = LLMClient(provider="openai")._build_chat_model()

    assert model is not None
    assert model.model_name == "gemini-2.5-flash"
    assert str(model.openai_api_base).rstrip("/") == "https://generativelanguage.googleapis.com/v1beta/openai"


def test_pii_is_redacted_for_external_custom_base_url_only(monkeypatch):
    captured: list[str] = []

    class _CapturingModel:
        async def ainvoke(self, messages):
            captured.append(messages[1].content)
            return _Reply("Clean pitch.")

    monkeypatch.setattr(
        settings,
        "OPENAI_BASE_URL",
        "https://generativelanguage.googleapis.com/v1beta/openai/",
    )
    client = LLMClient(provider="openai")
    monkeypatch.setattr(client, "_build_chat_model", lambda: _CapturingModel())

    prompt = "Contact ali@acme.com.pk or +92 300 1234567 about WMS."
    assert asyncio.run(client.agenerate("sys", prompt, ["fact"])) == "Clean pitch."
    assert "ali@acme.com.pk" not in captured[0]
    assert "1234567" not in captured[0]
    assert "[EMAIL]" in captured[0]
    assert "[PHONE]" in captured[0]

    monkeypatch.setattr(settings, "OPENAI_BASE_URL", "http://localhost:11434/v1")
    assert asyncio.run(client.agenerate("sys", prompt, ["fact"])) == "Clean pitch."
    assert "ali@acme.com.pk" in captured[1]


def test_fallback_llm_triggers_on_primary_failure_and_redacts_pii(monkeypatch):
    captured: list[str] = []

    class _FallbackModel:
        async def ainvoke(self, messages):
            captured.append(messages[1].content)
            return _Reply("Fallback pitch.")

    monkeypatch.setattr(settings, "FALLBACK_LLM_API_KEY", "test-groq-key")
    monkeypatch.setattr(settings, "FALLBACK_LLM_BASE_URL", "https://api.groq.com/openai/v1")
    client = LLMClient(provider="openai")
    monkeypatch.setattr(client, "_build_chat_model", lambda: _Model(RuntimeError("429 rate limit")))
    monkeypatch.setattr(client, "_build_fallback_chat_model", lambda: _FallbackModel())

    reply = asyncio.run(
        client.agenerate("sys", "Email ceo@acme.pk about WMS.", ["fact"])
    )
    assert reply == "Fallback pitch."
    assert "ceo@acme.pk" not in captured[0]
    assert "[EMAIL]" in captured[0]


def test_person_names_redacted_while_company_name_kept(monkeypatch):
    captured: list[str] = []

    class _CapturingModel:
        async def ainvoke(self, messages):
            captured.append(messages[1].content)
            return _Reply("Safe pitch.")

    monkeypatch.setattr(
        settings,
        "OPENAI_BASE_URL",
        "https://generativelanguage.googleapis.com/v1beta/openai/",
    )
    client = LLMClient(provider="openai")
    monkeypatch.setattr(client, "_build_chat_model", lambda: _CapturingModel())

    reply = asyncio.run(
        client.agenerate(
            "sys",
            "Write a pitch for Acme Pharma addressed to Tariq Mehmood.",
            ["fact"],
            person_names=["Tariq Mehmood"],
        )
    )
    assert reply == "Safe pitch."
    assert "Acme Pharma" in captured[0]
    assert "Tariq Mehmood" not in captured[0]
    assert "[PERSON]" in captured[0]
