"""HTTP schemas for the rooms domain."""

from __future__ import annotations

from typing import Literal  # noqa: TC003 - Pydantic needs runtime Literal for model_rebuild

from pydantic import BaseModel

from app.core.types import GamePhase


class RoomStatusResponse(BaseModel):
    """Response for room status checks."""

    exists: bool
    players: int | None = None
    game_phase: GamePhase | None = None
    # Seconds; absent until the host changes it, so the client shows its default.
    drawing_time_limit: int | None = None


class CreateRoomResponse(BaseModel):
    """Response for newly created room."""

    room_code: str


class QuickPlayResponse(BaseModel):
    """Response for quick-play: a joinable room, existing or freshly created."""

    room_code: str
    kind: Literal["existing", "created"]
