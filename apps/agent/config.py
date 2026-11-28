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

    # Search & Verification
    SERPER_API_KEY: str = ""
    TAVILY_API_KEY: str = ""
    BRAVE_SEARCH_API_KEY: str = ""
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

    # Rate limits (requests per minute)
    SERPER_REQUESTS_PER_MINUTE: int = 10
    TAVILY_REQUESTS_PER_MINUTE: int = 20
    BRAVE_REQUESTS_PER_MINUTE: int = 10
    ZEROBOUNCE_REQUESTS_PER_MINUTE: int = 20
    LLM_REQUESTS_PER_MINUTE: int = 30

    model_config = SettingsConfigDict(
        env_file=(".env", "../../.env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()


settings = get_settings()
