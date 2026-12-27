"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime settings for local dev and Google Cloud Run."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gemini_api_key: str = ""
    app_access_key: str = ""
    session_secret: str = ""

    # Models (Hito 1)
    gemini_live_model: str = "gemini-live-1"
    gemini_chat_model: str = "gemini-3.5-flash-lite"
    gemini_live_voice: str = "Aoede"

    # Server & CORS
    port: int = 8080
    cors_origins: str = "http://localhost:5173"
    session_ttl_seconds: int = 60 * 60 * 24 * 7  # 7 days

    # Static frontend directory (populated in Docker multi-stage build)
    static_dir: str = str(Path(__file__).resolve().parent.parent / "static")

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def effective_session_secret(self) -> bytes:
        raw = self.session_secret or f"{self.app_access_key}:avatar-session-v1"
        return raw.encode("utf-8")


@lru_cache
def get_settings() -> Settings:
    return Settings()
