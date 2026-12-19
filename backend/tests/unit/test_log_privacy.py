"""Server log lines name players by id only: names are personal data the logs must not keep."""

from __future__ import annotations

import json
import logging
import time
from typing import TYPE_CHECKING

import pytest

from app.core.config import settings
from app.rooms import kick_vote, player_lifecycle
from app.rooms.protocol import HostChangedEvent
from app.rooms.session import RoomWebSocketSession
from app.rooms.state import GamePhase
from tests.support import TestWebSocket, as_websocket

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from app.rooms.manager import GameRoom

# Distinct enough that no room code, id or message text contains them by chance.
NAMES = {"p1": "Zelda Quillfeather", "p2": "Bram Inkwell", "p3": "Odette Smudge", "p4": "Kasimir Doodle"}


async def _fill(room: GameRoom) -> None:
    room.metadata.is_private = False  # vote kicks only run in public rooms
    for player_id, name in NAMES.items():
        await player_lifecycle.add_player(room, player_id, name, as_websocket(TestWebSocket()), rejoin_key=player_id)


async def _vote_kick(room: GameRoom) -> None:
    await kick_vote.initiate_kick_vote(room, "p2", "p4")
    await kick_vote.cast_kick_vote(room, "p3", "p4")


async def _host_kick(room: GameRoom) -> None:
    await kick_vote.initiate_kick_vote(room, "p1", "p3")


async def _idle(room: GameRoom) -> None:
    room.metadata.game_phase = GamePhase.DRAWING
    room.players["p2"].last_activity = time.time() - settings.idle_timeout_seconds - 1
    await room.check_idle_players()


async def _send_error(room: GameRoom) -> None:
    room.players["p2"].websocket = as_websocket(TestWebSocket(send_error=RuntimeError("gone")))
    await room.broadcast(HostChangedEvent(newHostId="p1"))


async def _join_refused(room: GameRoom) -> None:
    session = RoomWebSocketSession(room, as_websocket(TestWebSocket()))
    await session.handle(json.dumps({"type": "join", "playerId": "p2", "name": NAMES["p2"], "rejoinKey": "wrong"}))


async def _malformed_join(room: GameRoom) -> None:
    session = RoomWebSocketSession(room, as_websocket(TestWebSocket()))
    # A name past the 80-character cap fails validation, and the error text would quote it.
    too_long = " ".join([NAMES["p3"]] * 7)
    await session.handle(json.dumps({"type": "join", "playerId": "p9", "name": too_long, "rejoinKey": "p9"}))


async def _host_transfer(room: GameRoom) -> None:
    await player_lifecycle.disconnect_player(room, "p1")
    await player_lifecycle.delayed_host_transfer(room, "p1")


async def _host_reconnect(room: GameRoom) -> None:
    await player_lifecycle.disconnect_player(room, "p1")
    await player_lifecycle.add_player(room, "p1", NAMES["p1"], as_websocket(TestWebSocket()), rejoin_key="p1")


@pytest.mark.parametrize(
    "path",
    [
        _vote_kick,
        _host_kick,
        _idle,
        _send_error,
        _join_refused,
        _malformed_join,
        _host_transfer,
        _host_reconnect,
    ],
    ids=lambda path: path.__name__.strip("_"),
)
async def test_logs_carry_no_player_names(
    game_room: GameRoom,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
    path: Callable[[GameRoom], Awaitable[None]],
) -> None:
    """Each path logs its line with the player's id and without any player's name."""
    monkeypatch.setattr(settings, "host_transfer_delay_ms", 0)
    await _fill(game_room)
    caplog.clear()
    with caplog.at_level(logging.INFO):
        await path(game_room)

    assert caplog.records, "the path logged nothing, so the test proves nothing"
    logged = caplog.text
    assert not [name for name in NAMES.values() if name in logged], logged
