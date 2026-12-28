from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    bot_token: str = ""
    bot_username: str = "T_W_Manager_bot"
    database_url: str = "sqlite+aiosqlite:///./time_work_manager.db"
    api_origin: str = "*"
    webapp_url: str = "https://example.com"
    app_url: str = "http://localhost:8000"
    webhook_secret: str = ""
    admin_user_ids: str = ""
    dev_user_id: int = 0


@lru_cache
def settings() -> Settings:
    return Settings()


def admin_ids() -> set[int]:
    raw = settings().admin_user_ids.strip()
    if not raw:
        return set()
    return {int(x.strip()) for x in raw.split(",") if x.strip()}
