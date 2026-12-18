from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables and .env files."""

    APP_NAME: str = "INFA Agent Service"
    LOG_LEVEL: str = "INFO"

    # Infrastructure
    REDIS_URL: str = "redis://localhost:6379"
    DATABASE_URL: str = "postgresql://infa:infa123@localhost:5432/infa_db"
    AGENT_SERVICE_URL: str = "http://localhost:8001"

    # LLM
    LLM_PROVIDER: str = "anthropic"
    ANTHROPIC_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"
    ANTHROPIC_MODEL: str = "claude-haiku-5-5"
    OPENAI_MODEL: str = "gpt-4o-mini"
    # Empty = default OpenAI endpoint; set for Gemini/Groq/OpenRouter/Ollama OpenAI-compatible APIs.
    OPENAI_BASE_URL: str = ""
    # Optional fallback OpenAI-compatible LLM (e.g. Groq free tier or local Ollama) when primary fails/rate-limits.
    FALLBACK_LLM_API_KEY: str = ""
    FALLBACK_LLM_MODEL: str = "llama-3.3-70b-versatile"
    FALLBACK_LLM_BASE_URL: str = "https://api.groq.com/openai/v1"

    # Search & Verification
    PAID_PROVIDER_ALLOWLIST: set[str] = set()
    GEMINI_DAILY_CALL_CAP: int = 0
    GEMINI_RPM: int = 0
    SERPER_API_KEY: str = ""
    TAVILY_API_KEY: str = ""
    BRAVE_SEARCH_API_KEY: str = ""
    GOOGLE_PLACES_API_KEY: str = ""
    # Set only with a Brave plan whose terms allow storing results.
    BRAVE_STORAGE_PERMITTED: bool = False
    # Apollo contact lookups spend 1-9 credits per person, so they are off until set.
    APOLLO_ENRICH_PER_COMPANY: int = 0
    ZEROBOUNCE_API_KEY: str = ""
    ZEROBOUNCE_API_KEY_FALLBACK: str = ""

    # B2B Data (optional)
    APOLLO_API_KEY: str = ""
    APOLLO_API_KEY_FALLBACK: str = ""
    PROSPEO_API_KEY: str = ""
    CUFINDER_API_KEY: str = ""
    DATAGAMA_API_KEY: str = ""
    HUNTER_API_KEY: str = ""

    # Internal NestJS API callback
    API_CALLBACK_URL: str = "http://127.0.0.1:3001/api/agents/internal/progress"
    INTERNAL_AGENT_SECRET: str = ""

    # Playwright
    PLAYWRIGHT_HEADLESS: bool = True
    PLAYWRIGHT_TIMEOUT_MS: int = 30000

    # Website crawler budgets and source policy
    SCRAPER_MAX_PAGES: int = 20
    SCRAPER_MAX_DEPTH: int = 2
    SCRAPER_MAX_SECONDS: int = 90
    SCRAPER_MAX_RETRIES: int = 2
    SCRAPER_BROWSER_FALLBACK: bool = False
    SCRAPER_EXPAND_LIST_PAGES: bool = False
    SCRAPER_BLOCKED_DOMAINS: str = ""
    SCRAPER_MANUAL_ONLY_DOMAINS: str = ""

    # Extraction v2 feature flags (default OFF until each slice gate passes)
    EXTRACT_L5_PATTERNS: bool = False
    EXTRACT_L0_DOMAIN_FIX: bool = False
    EXTRACT_L3_CRAWL_V2: bool = False
    EXTRACT_L1_FINGERPRINT: bool = False
    EXTRACT_L2_STRUCTURED: bool = False
    # Free SMTP RCPT probe (no mail is sent). Off by default: needs outbound
    # port 25 and probing from a dev PC/ISP IP can hurt its reputation.
    EMAIL_SMTP_PROBE_ENABLED: bool = False
    EMAIL_SMTP_PROBE_HELO: str = "localhost"
    EMAIL_SMTP_PROBE_FROM: str = ""
    EXTRACT_L4_RENDER: bool = False
    EXTRACT_L6_PEOPLE: bool = False

    # Rate limits (requests per minute)
    SERPER_REQUESTS_PER_MINUTE: int = 10
    TAVILY_REQUESTS_PER_MINUTE: int = 20
    BRAVE_REQUESTS_PER_MINUTE: int = 10
    ZEROBOUNCE_REQUESTS_PER_MINUTE: int = 20
    LLM_REQUESTS_PER_MINUTE: int = 30

    model_config = SettingsConfigDict(
        env_file="../../.env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()


settings = get_settings()


def is_feature_enabled(flag_name: str) -> bool:
    """Return boolean feature flag from settings, respecting runtime/test overrides."""
    return bool(getattr(settings, flag_name, False))
