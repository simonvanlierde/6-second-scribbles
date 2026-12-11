"""Guards that keep Redis under its memory cap and prod safe: TTLs on every key, prod config."""

from __future__ import annotations

from typing import TYPE_CHECKING
from unittest.mock import AsyncMock

import pytest
from pydantic import SecretStr, ValidationError

from app.core import config as config_module
from app.core import redis as redis_module
from app.core.config import Settings
from app.rooms import router as room_router

if TYPE_CHECKING:
    from fakeredis.aioredis import FakeRedis
    from fastapi.testclient import TestClient

OK = 200
PROD_DB_PASSWORD = SecretStr("not-the-default")


async def test_every_key_the_app_writes_can_be_evicted(
    test_client: TestClient,
    fake_redis: FakeRedis,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Prod runs volatile-lru, which evicts only keys with a TTL; a key without one fills memory for good."""
    monkeypatch.setattr(room_router, "get_redis", AsyncMock(return_value=fake_redis))

    assert test_client.post("/api/rooms/quick-play").status_code == OK
    await redis_module.cache_localized_scoring_targets(1, "en", [1, 2], {"cat": ["cat"]})
    await redis_module.cache_category_locale_availability(None, [{"id": 1}])

    keys = [key async for key in fake_redis.scan_iter()]
    prefixes = {key.split(":", 1)[0] for key in keys}
    assert {"rate_limit", "room", "cat_targets", "category_locale_availability"} <= prefixes
    assert {key: await fake_redis.ttl(key) for key in keys if await fake_redis.ttl(key) < 0} == {}


def test_prod_refuses_the_default_database_password(monkeypatch: pytest.MonkeyPatch) -> None:
    """The dev default password must not reach prod; any other value starts."""
    monkeypatch.setattr(config_module, "IS_PROD", True)
    origins = ["https://scribbles.example"]
    dev_default = Settings.model_fields["postgres_password"].default

    with pytest.raises(ValidationError, match="default database password"):
        Settings(_env_file=None, allowed_origins=origins, postgres_password=dev_default)
    started = Settings(_env_file=None, allowed_origins=origins, postgres_password=PROD_DB_PASSWORD)
    assert started.allowed_origins == origins
