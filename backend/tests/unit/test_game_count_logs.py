"""Each game logs one anonymous line when it starts and one when it finishes."""

from typing import TYPE_CHECKING
from unittest.mock import AsyncMock, Mock

import pytest
from structlog.testing import capture_logs

from app.rooms import player_lifecycle, rounds
from app.rooms.manager import NOT_ENOUGH_PLAYERS, GameRoom
from app.rooms.state import PlayerPromptAssignmentState
from tests.support import TestWebSocket, as_websocket

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator, Mapping, Sequence

ROOM_CODE = "CNTS01"
PLAYERS = {"pid-alice": "Alice", "pid-bob": "Bob"}
REJOIN_KEY = "rejoin-secret"
CARD = PlayerPromptAssignmentState(category_id=1, category="Pets", item_ids=[1], items=["cat"])
COMMON_KEYS = {"event", "log_level", "players", "spectators", "rounds", "locale"}


@pytest.fixture
async def room(monkeypatch: pytest.MonkeyPatch) -> AsyncGenerator[GameRoom]:
    """A lobby with two players and one spectator, set up for a 3-round game in Dutch."""
    room = GameRoom(ROOM_CODE)
    for pid, name in PLAYERS.items():
        await player_lifecycle.add_player(room, pid, name, as_websocket(TestWebSocket()), rejoin_key=REJOIN_KEY)
    room.add_observer(as_websocket(TestWebSocket()))
    room.metadata.default_locale = "nl"
    rounds.configure_game(room, drawing_time_limit=30, guessing_time_limit=60, difficulty=None, max_rounds=3)
    monkeypatch.setattr(room, "persist", AsyncMock())
    monkeypatch.setattr(room, "send_round_start", AsyncMock())
    monkeypatch.setattr(room.scheduler, "schedule_guessing_start", Mock())
    monkeypatch.setattr(room.scheduler, "schedule_restart", Mock())
    monkeypatch.setattr(room, "_build_server_round_assignments", AsyncMock(return_value=dict.fromkeys(PLAYERS, CARD)))
    yield room
    await room.scheduler.shutdown()


def _game_lines(logs: Sequence[Mapping[str, object]]) -> list[Mapping[str, object]]:
    return [line for line in logs if line["event"] in {"game_started", "game_finished"}]


def _assert_anonymous(line: Mapping[str, object]) -> None:
    text = repr(line)
    for personal in (ROOM_CODE, REJOIN_KEY, *PLAYERS, *PLAYERS.values()):
        assert personal not in text


async def test_a_played_game_logs_start_and_finish_counts(room: GameRoom) -> None:
    """Round 1 logs game_started; the final results log game_finished with rounds played and duration."""
    with capture_logs() as logs:
        await room.start_round_with_server_cards()
        await room.start_round_with_server_cards()  # round 2 logs no second start
        await room.end_game()

    started, finished = _game_lines(logs)
    assert started.keys() == COMMON_KEYS
    assert started == {
        "event": "game_started",
        "log_level": "info",
        "players": 2,
        "spectators": 1,
        "rounds": 3,
        "locale": "nl",
    }
    assert finished.keys() == COMMON_KEYS | {"outcome", "rounds_played", "duration_s"}
    assert finished == {
        **started,
        "event": "game_finished",
        "outcome": "completed",
        "rounds_played": 2,
        "duration_s": 0,
    }
    for line in (started, finished):
        _assert_anonymous(line)


async def test_a_game_ended_short_handed_logs_its_reason(room: GameRoom) -> None:
    """A game that ends because players left is counted with that outcome."""
    await room.start_round_with_server_cards()
    room.game_started_at = None  # as after a backend restart

    with capture_logs() as logs:
        await room.end_game(reason=NOT_ENOUGH_PLAYERS)

    (finished,) = _game_lines(logs)
    assert finished["outcome"] == NOT_ENOUGH_PLAYERS
    assert finished["duration_s"] is None
    _assert_anonymous(finished)
