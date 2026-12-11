"""On the final results, players say they are ready for a rematch and the host starts it."""

import json
from typing import TYPE_CHECKING, cast

import pytest

from app.core.config import settings
from app.core.types import GamePhase
from app.rooms import actions, player_lifecycle, rounds
from app.rooms.manager import GameRoom
from app.rooms.protocol import PlayerReadyEvent, StartGameEvent
from app.rooms.session import RoomWebSocketSession
from app.rooms.state import PlayerPromptAssignmentState
from tests.support import TestWebSocket, as_websocket

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator

CARD = PlayerPromptAssignmentState(category_id=1, category="Pets", item_ids=[1], items=["cat"])
READY_STATUS = "ready_status"
RESTART_GAME = "restart_game"
START_GAME = "start_game"


@pytest.fixture
async def room(monkeypatch: pytest.MonkeyPatch) -> AsyncGenerator[GameRoom]:
    """A room with host a and players b and c, in round 1 of 3."""
    monkeypatch.setattr(settings, "final_results_restart_seconds", 60)
    room = GameRoom("REMATCH")
    for pid in ("a", "b", "c"):
        await player_lifecycle.add_player(room, pid, pid.upper(), as_websocket(TestWebSocket()))
    rounds.configure_game(room, drawing_time_limit=45, guessing_time_limit=30, difficulty="hard", max_rounds=3)
    rounds.start_round(room, round_number=1, cards=dict.fromkeys(room.players, CARD))
    yield room
    await room.scheduler.shutdown()


def _session(room: GameRoom, player_id: str) -> RoomWebSocketSession:
    session = RoomWebSocketSession(room, room.players[player_id].websocket)
    session.player_id = player_id
    return session


def _sent(room: GameRoom, player_id: str) -> list[dict[str, object]]:
    websocket = cast("TestWebSocket", room.players[player_id].websocket)
    return [json.loads(text) for text in websocket.sent_texts]


def _ready(player_id: str) -> PlayerReadyEvent:
    return PlayerReadyEvent.model_validate({"type": "player_ready", "playerId": player_id})


def _start() -> StartGameEvent:
    # The host's stored settings, as ResultsView sends them.
    return StartGameEvent.model_validate(
        {"type": "start_game", "difficulty": "hard", "rounds": 3, "drawingTimeLimit": 45, "guessingTimeLimit": 30},
    )


async def test_ready_on_final_results_is_counted_and_broadcast(room: GameRoom) -> None:
    """A player ready on the final results is counted for everyone and in room_state."""
    await room.end_game()

    await actions.handle_player_ready(_session(room, "b"), _ready("b"))

    assert room.metadata.ready_players == {"b"}
    assert _sent(room, "a")[-1] == {"type": READY_STATUS, "readyCount": 1, "totalPlayers": 3}
    assert room.room_state_event().ready_count == 1
    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS


async def test_players_done_drawing_are_not_ready_for_a_rematch(room: GameRoom) -> None:
    """Ending the game mid-drawing does not carry 'done drawing' over as rematch readiness."""
    room.metadata.mark_ready("b")

    await room.end_game()

    assert room.metadata.ready_players == set()


@pytest.mark.parametrize("phase", [GamePhase.LOBBY, GamePhase.GUESSING, GamePhase.ROUND_RESULTS])
async def test_ready_outside_drawing_and_final_results_is_ignored(room: GameRoom, phase: GamePhase) -> None:
    """Ready means nothing in the other phases."""
    room.metadata.game_phase = phase
    before = len(_sent(room, "a"))

    await actions.handle_player_ready(_session(room, "b"), _ready("b"))

    assert room.metadata.ready_players == set()
    assert len(_sent(room, "a")) == before


async def test_host_starts_the_rematch_from_final_results(room: GameRoom) -> None:
    """The host's start goes through the lobby into a new game in one step."""
    await room.end_game()
    await actions.handle_player_ready(_session(room, "b"), _ready("b"))
    before = len(_sent(room, "c"))

    await actions.handle_start_game(_session(room, "a"), _start())

    types = [message["type"] for message in _sent(room, "c")[before:]]
    assert types == [RESTART_GAME, START_GAME]
    assert room.metadata.game_phase == GamePhase.LOBBY  # the first round is dealt after the countdown
    assert room.metadata.ready_players == set()
    assert room.metadata.current_round == 0
    assert not room.scheduler.is_restart_pending()


async def test_rematch_with_one_player_left_stops_in_the_lobby(room: GameRoom) -> None:
    """Without a second player the rematch stops in the lobby, where others can join."""
    await room.end_game()
    for pid in ("b", "c"):
        room.players[pid].connected = False
    before = len(_sent(room, "a"))

    await actions.handle_start_game(_session(room, "a"), _start())

    types = [message["type"] for message in _sent(room, "a")[before:]]
    assert RESTART_GAME in types
    assert START_GAME not in types
    assert room.metadata.game_phase == GamePhase.LOBBY


async def test_only_the_host_starts_the_rematch(room: GameRoom) -> None:
    """A non-host start on the final results changes nothing."""
    await room.end_game()

    await actions.handle_start_game(_session(room, "b"), _start())

    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS


async def test_a_second_tap_does_not_start_a_second_game(room: GameRoom) -> None:
    """A double tap, or a new host tapping after a transfer, starts the rematch once."""
    await room.end_game()
    await actions.handle_start_game(_session(room, "a"), _start())
    before = len(_sent(room, "c"))

    await actions.handle_start_game(_session(room, "a"), _start())

    assert _sent(room, "c")[before:] == []
    assert room.scheduler.is_next_round_pending()


async def test_rematch_after_the_auto_return_still_starts(room: GameRoom) -> None:
    """If the room already went back to the lobby on its own, the host's tap starts the game there."""
    await room.end_game()
    await room.restart_game()
    before = len(_sent(room, "c"))

    await actions.handle_start_game(_session(room, "a"), _start())

    assert [message["type"] for message in _sent(room, "c")[before:]] == [START_GAME]
    assert room.scheduler.is_next_round_pending()
