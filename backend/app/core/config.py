"""Application configuration via pydantic-settings."""

import os
from typing import TYPE_CHECKING, Annotated  # Needed for runtime  validation of Pydantic Settings

from pydantic import SecretStr, computed_field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

if TYPE_CHECKING:
    from typing import Self

# ENV=dev loads .env.dev, ENV=prod loads .env.prod, etc.
# If the resolved file does not exist, pydantic-settings ignores it silently.
_ENV_STR = os.getenv("ENV", "dev").lower()
IS_PROD = _ENV_STR == "prod"  # noqa: PLR2004 # only prod vs. non-prod is distinguished


class Settings(BaseSettings):
    """Application configuration loaded from environment variables or .env file."""

    model_config = SettingsConfigDict(env_file=f".env.{_ENV_STR}", env_file_encoding="utf-8")

    # Database configuration
    postgres_host: str = "localhost"
    postgres_port: int = 5432
    postgres_user: str = "postgres"
    postgres_password: SecretStr = SecretStr("password")
    postgres_db: str = "scribbles_dev"

    @computed_field
    @property
    def database_url(self) -> str:
        """Construct the async database URL from individual components."""
        return (
            f"postgresql+asyncpg://{self.postgres_user}:{self.postgres_password.get_secret_value()}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )

    # Cache configuration
    redis_host: str = "localhost"
    redis_port: int = 6379
    auth_session_ttl_seconds: int = 60 * 60 * 24 * 30
    session_cookie_name: str = "scribbles_session"
    auth_guest_rate_limit: int = 20
    auth_guest_rate_window_seconds: int = 60
    # Guest sign-ups one IP (or IPv6 /64) may make per day. A visitor needs one per
    # 30-day session; the cap keeps a few networks from filling Redis with sessions.
    auth_guest_daily_limit: int = 30
    category_locale_availability_ttl_seconds: int = 120
    category_cache_ttl_seconds: int = 60 * 60 * 24

    @computed_field
    @property
    def redis_url(self) -> str:
        """Construct the Redis URL from host and port."""
        return f"redis://{self.redis_host}:{self.redis_port}"

    # Network configuration
    server_host: str = "127.0.0.1"
    server_port: int = 8000
    # Allowed origins are validated below in _prod_safety_checks.
    # NoDecode keeps pydantic-settings from JSON-parsing the env value so the
    # validator below can accept a plain comma-separated string (e.g. in .env.prod).
    allowed_origins: Annotated[list[str] | None, NoDecode] = None

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def _split_allowed_origins(cls, value: object) -> object:
        """Allow ALLOWED_ORIGINS to be a comma-separated string in env files."""
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    # Game configuration
    max_players: int = 10
    # Every broadcast is sent to each spectator too, so cap them per room.
    max_observers: int = 20
    # Grace period before transferring host after a disconnect. Must comfortably
    # exceed a page refresh round-trip so a reconnecting host keeps the role.
    host_transfer_delay_ms: int = 5000
    idle_timeout_seconds: int = 180
    room_ttl_seconds: int = 300
    room_hibernation_delay_seconds: int = 60
    game_start_delay_seconds: int = 1
    drawing_to_guessing_buffer_seconds: int = 2
    round_results_countdown_seconds: int = 15
    # How long the host may hold the round results before the next round starts anyway.
    round_results_hold_seconds: int = 120
    game_complete_delay_seconds: int = 5
    # How long the final results stay up before the server sends the room back to the lobby.
    final_results_restart_seconds: int = 180
    kick_vote_timeout_seconds: int = 60

    # Abuse / overload protection
    # Only trust the X-Forwarded-For header for client identification when the app
    # runs behind a proxy that sets it (e.g. the prod Caddy setup). Trusting it by
    # default would let a client spoof a fresh IP per request and bypass per-IP
    # throttles, so it stays off unless explicitly enabled.
    rate_limit_trust_forwarded_for: bool = IS_PROD
    max_total_rooms: int = 500
    # Open rooms one network may have created at once. Households share one IP,
    # so this counts rooms, not players or sockets.
    max_rooms_per_client: int = 5
    ws_max_message_bytes: int = 64 * 1024
    ws_draw_messages_per_window: int = 60
    ws_draw_window_seconds: int = 1
    # Every other client event: at most 20 per 2-second window per connection. A player's
    # busiest moment (one guess per other player, max_players - 1, plus ready) fits in one.
    # Reactions get a separate window of the same size.
    ws_event_messages_per_window: int = 20
    ws_event_window_seconds: int = 2
    ws_state_requests_per_window: int = 5
    ws_send_timeout_seconds: float = 5.0
    ws_state_window_seconds: int = 5
    room_creation_rate_limit: int = 10
    room_creation_rate_window_seconds: int = 60

    @model_validator(mode="after")
    def _prod_safety_checks(self) -> Self:
        if not IS_PROD:
            if not self.allowed_origins:
                self.allowed_origins = ["*"]
        else:
            # Production safety checks: ensure explicit origins and no wildcard.
            if not self.allowed_origins:
                msg = (
                    "Production ENV detected but `allowed_origins` is not set. "
                    "Set allowed_origins in .env.prod to a list of trusted origins."
                )
                raise ValueError(msg)
            if "*" in self.allowed_origins:  # noqa: PLR2004 # '*' is a common wildcard for "allow all origins"
                msg = (
                    "Wildcard origin ('*') is not permitted in production. "
                    "Set `allowed_origins` to a concrete list of origins in .env.prod."
                )
                raise ValueError(msg)
            # The default is the dev password from .env.example.
            if self.postgres_password == type(self).model_fields["postgres_password"].default:
                msg = "Production ENV detected with the default database password. Set POSTGRES_PASSWORD in .env.prod."
                raise ValueError(msg)
        return self


settings = Settings()
