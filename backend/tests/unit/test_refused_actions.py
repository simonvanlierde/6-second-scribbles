"""A connection without the right role cannot change a room or make it broadcast.

Each event runs in a room where the allowed sender would change something, and
`test_allowed_sender_changes_the_room` checks that, so a refusal is never a no-op by accident.
"""

from __future__ import annotations

import json
import time
from typing import TYPE_CHECKING, cast

import pytest

from app.core.types import GamePhase
from app.rooms import player_lifecycle
from app.rooms.actions import _HANDLERS
from app.rooms.kick_vote import KickVote
from app.rooms.manager import GameRoom
from app.rooms.session import RoomWebSocketSession
from app.rooms.state import PlayerPromptAssignmentState
from tests.constants import DRAWING_DATA_URL
from tests.support import TestWebSocket, as_websocket

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator

HOST, PLAYER, OTHER, NEWCOMER = "h", "p", "q", "r"
NON_HOST, SPECTATOR, NOT_JOINED = "non-host", "spectator", "not joined"

STROKE = {"color": "#000000", "width": 4, "points": [10, 10, 20, 20]}

# event type -> (phase the room is in, payload). The payload names another player
# where the event carries one, so player_ready and submit_guess also test impersonation.
HOST_ONLY: dict[str, tuple[GamePhase, dict[str, object]]] = {
    "start_game": (GamePhase.LOBBY, {"rounds": 3}),
    "restart_game": (GamePhase.FINAL_RESULTS, {}),
    "settings_update": (GamePhase.LOBBY, {"rounds": 7}),
    "default_locale_update": (GamePhase.LOBBY, {"locale": "nl"}),
    "drawpad_clear": (GamePhase.LOBBY, {}),
    "pad_visibility": (GamePhase.LOBBY, {"visible": False}),
    "privacy_changed": (GamePhase.LOBBY, {"isPrivate": True}),
    "hold_results": (GamePhase.ROUND_RESULTS, {}),
    "advance_round": (GamePhase.ROUND_RESULTS, {}),
}
JOINED_ONLY: dict[str, tuple[GamePhase, dict[str, object]]] = {
    "leave": (GamePhase.LOBBY, {}),
    "draw_stroke": (GamePhase.DRAWING, {"drawing": DRAWING_DATA_URL}),
    "draw_stroke_partial": (GamePhase.LOBBY, {"stroke": STROKE, "strokeStart": True}),
    "initiate_kick": (GamePhase.LOBBY, {"targetPlayerId": NEWCOMER}),
    "cast_kick_vote": (GamePhase.LOBBY, {"targetPlayerId": OTHER}),
}
# Spectators may react to drawings too; a socket that has not joined or watched may not.
JOINED_OR_WATCHING: dict[str, tuple[GamePhase, dict[str, object]]] = {
    "reaction_send": (GamePhase.ROUND_RESULTS, {"drawingId": HOST, "reactionKey": "laugh"}),
}
OWN_PLAYER_ID: dict[str, tuple[GamePhase, dict[str, object]]] = {
    "player_ready": (GamePhase.DRAWING, {"playerId": HOST}),
    "submit_guess": (GamePhase.GUESSING, {"playerId": HOST, "targetPlayerId": PLAYER, "guesses": ["cat"]}),
}
# Open to any connection: joining, watching, and asking for the current snapshot.
OPEN = {"join", "watch", "request_game_state"}

REFUSED_CASES = [
    *((event, role) for event in HOST_ONLY for role in (NON_HOST, SPECTATOR, NOT_JOINED)),
    *((event, role) for event in JOINED_ONLY for role in (SPECTATOR, NOT_JOINED)),
    *((event, NOT_JOINED) for event in JOINED_OR_WATCHING),
    *((event, role) for event in OWN_PLAYER_ID for role in (NON_HOST, SPECTATOR, NOT_JOINED)),
]
EVENTS = {**HOST_ONLY, **JOINED_ONLY, **JOINED_OR_WATCHING, **OWN_PLAYER_ID}


async def _seat(room: GameRoom, player_id: str) -> TestWebSocket:
    socket = TestWebSocket()
    await player_lifecycle.add_player(room, player_id, player_id.upper(), as_websocket(socket), rejoin_key=player_id)
    return socket


@pytest.fixture
async def room() -> AsyncGenerator[GameRoom]:
    """Four players (h hosts), a kick vote under way against q, a round's cards dealt, h's drawing in."""
    room = GameRoom("REFUSE")
    room.metadata.is_private = False  # vote kicks only run in public rooms
    for player_id in (HOST, PLAYER, OTHER, NEWCOMER):
        await _seat(room, player_id)
    room.active_kick_votes[OTHER] = KickVote(
        target_player_id=OTHER, target_player_name="Q", voters={HOST}, expires_at=time.time() + 60
    )
    now_ms = int(time.time() * 1000)
    room.metadata.round_start_time = now_ms
    room.metadata.guessing_start_time = now_ms
    room.metadata.player_assignments = {
        player_id: PlayerPromptAssignmentState(category="Animals", items=["cat"]) for player_id in room.players
    }
    room.metadata.guess_targets = {HOST: PLAYER, PLAYER: OTHER, OTHER: NEWCOMER, NEWCOMER: HOST}
    room.round_drawings[HOST] = DRAWING_DATA_URL
    yield room
    await room.scheduler.shutdown()


def _session(room: GameRoom, role: str) -> RoomWebSocketSession:
    if role in {HOST, PLAYER}:
        session = RoomWebSocketSession(room, room.players[role].websocket)
        session.player_id = role
        return session
    session = RoomWebSocketSession(room, as_websocket(TestWebSocket()))
    if role == SPECTATOR:
        assert room.add_observer(session.websocket)
        session.is_observer = True
    return session


def _snapshot(room: GameRoom) -> object:
    return (
        room.to_state().model_dump(mode="json"),
        sorted(room.players),
        dict(room.round_drawings),
        [stroke.model_dump() for stroke in room.lobby_strokes],
        list(room._pending_fragments),  # noqa: SLF001
        {target: sorted(vote.voters) for target, vote in room.active_kick_votes.items()},
        room.scheduler.is_next_round_pending(),
        room.scheduler.results_timer,
    )


async def _send(room: GameRoom, role: str, event_type: str) -> tuple[object, object, list[TestWebSocket]]:
    """Put the room in the event's phase, send the event as `role`, return state before, after, and onlookers."""
    phase, payload = EVENTS[event_type]
    room.metadata.game_phase = phase
    if phase == GamePhase.ROUND_RESULTS:
        room.scheduler.schedule_next_round(60)
    sender = _session(room, PLAYER if role == NON_HOST else role)
    everyone = [*room.players.values(), *room.observers]
    onlookers = [cast("TestWebSocket", p.websocket) for p in everyone if p.websocket is not sender.websocket]
    for socket in onlookers:
        socket.sent_texts.clear()
    before = _snapshot(room)
    await sender.handle(json.dumps({"type": event_type, **payload}))
    return before, _snapshot(room), onlookers


def test_every_handled_event_is_classified() -> None:
    """A new client event has to be listed here as open or as needing a role."""
    assert set(EVENTS) | OPEN == set(_HANDLERS)


@pytest.mark.parametrize(("event_type", "role"), REFUSED_CASES)
async def test_refused_sender_changes_nothing(room: GameRoom, event_type: str, role: str) -> None:
    """A non-host, a spectator or an unjoined socket cannot act for the host or for another player."""
    before, after, onlookers = await _send(room, role, event_type)

    assert after == before
    assert [socket.sent_texts for socket in onlookers] == [[] for _ in onlookers]


@pytest.mark.parametrize("event_type", list(EVENTS))
async def test_allowed_sender_changes_the_room(room: GameRoom, event_type: str) -> None:
    """The same event from the host, or the joined player it names, does change state or reach others."""
    allowed = HOST if event_type in HOST_ONLY or event_type in OWN_PLAYER_ID else PLAYER

    before, after, onlookers = await _send(room, allowed, event_type)

    assert after != before or any(socket.sent_texts for socket in onlookers)
