"""Join refusals reach players with their own code, and omitted phase lengths get the lobby's defaults."""

import json
import logging
import re
from pathlib import Path
from typing import TYPE_CHECKING
from unittest.mock import AsyncMock, Mock

import pytest

from app.core.config import settings
from app.rooms import actions, player_lifecycle, rounds
from app.rooms.manager import GameRoom
from app.rooms.protocol import JoinEvent, StartGameEvent
from app.rooms.session import RoomWebSocketSession
from app.rooms.state import RoomMetadataState
from tests.constants import IDENTITY_CONFLICT, KICKED, ROOM_FULL, SEATS_BUSY
from tests.support import TestWebSocket, as_websocket

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator

GAME_CONFIG = Path(__file__).resolve().parents[3] / "frontend" / "src" / "config" / "gameConfig.ts"


@pytest.fixture
async def room() -> AsyncGenerator[GameRoom]:
    """An empty lobby."""
    room = GameRoom("DEFS01")
    yield room
    await room.scheduler.shutdown()


def _join(player_id: str) -> JoinEvent:
    return JoinEvent.model_validate({"type": "join", "playerId": player_id, "name": player_id, "rejoinKey": "k"})


async def test_a_value_error_inside_add_player_is_not_sent_as_room_full(
    room: GameRoom, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """Only a JoinRefusedError becomes a join_error; any other fault is logged as a server error."""

    def broken_seat(*_args: object, **_kwargs: object) -> None:
        msg = "internal detail"
        raise ValueError(msg)

    monkeypatch.setattr(RoomMetadataState, "seat_player", broken_seat)
    websocket = TestWebSocket()

    await RoomWebSocketSession(room, as_websocket(websocket)).handle(_join("a").model_dump(by_alias=True))

    assert websocket.sent_texts == []
    assert any(record.levelno == logging.ERROR and record.exc_info for record in caplog.records)


@pytest.mark.parametrize(
    ("code", "message"),
    [
        (ROOM_FULL, f"Room is full (maximum {settings.max_players} players)"),
        (KICKED, "You were removed from this room."),
        (IDENTITY_CONFLICT, "This player is already in use in another browser or account."),
        (SEATS_BUSY, "Too many players left this room just now. Try again in a few minutes."),
    ],
)
async def test_each_join_refusal_keeps_its_wire_code_and_message(room: GameRoom, code: str, message: str) -> None:
    """The four refusals add_player raises reach the client unchanged."""
    if code == ROOM_FULL:
        for i in range(settings.max_players):
            await player_lifecycle.add_player(room, f"p{i}", "P", as_websocket(TestWebSocket()))
    elif code == KICKED:
        room.kicked_ids.add("a")
    elif code == IDENTITY_CONFLICT:
        await player_lifecycle.add_player(room, "a", "A", as_websocket(TestWebSocket()), rejoin_key="other")
    else:
        for i in range(player_lifecycle.MAX_ABSENT_BINDINGS):
            await player_lifecycle.add_player(room, f"gone{i}", "G", as_websocket(TestWebSocket()), rejoin_key="g")
            await player_lifecycle.remove_player(room, f"gone{i}")
    websocket = TestWebSocket()

    await actions.handle_join(RoomWebSocketSession(room, as_websocket(websocket)), _join("a"))

    assert json.loads(websocket.sent_texts[-1]) == {"type": "join_error", "error": code, "message": message}


async def test_start_game_without_a_drawing_time_draws_for_the_default(
    room: GameRoom, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The server times the drawing phase with the same length clients show (60 s, not 30)."""
    for pid in ("host", "b"):
        await player_lifecycle.add_player(room, pid, pid, as_websocket(TestWebSocket()))
    monkeypatch.setattr(room.scheduler, "schedule_first_round", Mock())
    monkeypatch.setattr(room, "persist", AsyncMock())
    schedule_guessing = Mock()
    monkeypatch.setattr(room.scheduler, "schedule_guessing_start", schedule_guessing)
    session = RoomWebSocketSession(room, as_websocket(TestWebSocket()))
    session.player_id = "host"

    await actions.handle_start_game(session, StartGameEvent(type="start_game"))
    monkeypatch.setattr(room, "_build_server_round_assignments", AsyncMock(return_value={}))
    monkeypatch.setattr(room, "send_round_start", AsyncMock())
    await room.start_round_with_server_cards()

    assert room.metadata.drawing_time_limit == 60
    schedule_guessing.assert_called_once_with(60)


def test_backend_defaults_match_the_lobby() -> None:
    """The lobby (gameConfig.ts) and the server start a game with the same phase lengths."""
    source = GAME_CONFIG.read_text()

    def frontend_default(key: str) -> int:
        # Any key order, spacing, line breaks or digit separators inside the entry's braces.
        match = re.search(rf"\b{key}\s*:\s*\{{[^}}]*?\bDEFAULT\s*:\s*([\d_]+)", source)
        assert match is not None, key
        return int(match.group(1))

    assert frontend_default("drawingTimeLimitSeconds") == rounds.DEFAULT_DRAWING_SECONDS
    assert frontend_default("guessingTimeLimitSeconds") == rounds.DEFAULT_GUESSING_SECONDS
