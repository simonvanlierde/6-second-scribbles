"""The host holds or skips the round results; a server deadline moves on without them.

Round results end at a deadline the server owns and sends as ``results_timer``.
The host may hold once, which moves the deadline out to the hold's cap, and may
press Next to start the next round now. Neither can stop the room for longer
than the cap.
"""

import asyncio
import json
from typing import TYPE_CHECKING, cast
from unittest.mock import AsyncMock

import pytest

from app.core.config import settings
from app.core.types import GamePhase
from app.rooms import player_lifecycle, rounds
from app.rooms.manager import GameRoom
from app.rooms.session import RoomWebSocketSession
from tests.support import TestWebSocket, as_websocket

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator

HOLD_SECONDS = 120
RESULTS_TIMER = "results_timer"
PERMISSION_ERROR = "permission_error"


@pytest.fixture
async def room(monkeypatch: pytest.MonkeyPatch) -> AsyncGenerator[GameRoom]:
    """Round 1 of 3 results with players a (host), b and c; the next round start is stubbed."""
    monkeypatch.setattr(settings, "round_results_hold_seconds", HOLD_SECONDS)
    room = GameRoom("HOLD01")
    for pid in ("a", "b", "c"):
        await player_lifecycle.add_player(room, pid, pid.upper(), as_websocket(TestWebSocket()))
    rounds.configure_game(room, drawing_time_limit=30, guessing_time_limit=60, difficulty=None, max_rounds=3)
    room.metadata.current_round = 1
    room.metadata.game_phase = GamePhase.ROUND_RESULTS
    room.start_round_with_server_cards = AsyncMock()  # type: ignore[method-assign]
    room.scheduler.schedule_next_round(settings.round_results_countdown_seconds)
    yield room
    await room.scheduler.shutdown()


def _session(room: GameRoom, player_id: str) -> RoomWebSocketSession:
    session = RoomWebSocketSession(room, room.players[player_id].websocket)
    session.player_id = player_id
    return session


def _sent(room: GameRoom, player_id: str) -> list[dict[str, object]]:
    websocket = cast("TestWebSocket", room.players[player_id].websocket)
    return [json.loads(text) for text in websocket.sent_texts]


def _timers(room: GameRoom, player_id: str) -> list[dict[str, object]]:
    return [m for m in _sent(room, player_id) if m["type"] == RESULTS_TIMER]


async def _send(room: GameRoom, player_id: str, event_type: str) -> None:
    await _session(room, player_id).handle(json.dumps({"type": event_type}))


async def _settle() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


def _round_starts(room: GameRoom) -> int:
    return cast("AsyncMock", room.start_round_with_server_cards).await_count


async def test_room_state_carries_the_deadline(room: GameRoom) -> None:
    """A reconnect during round results gets the same countdown, and a hold, back."""
    state = room.room_state_event(for_player_id="b").model_dump(by_alias=True)
    assert state["resultsTimer"]["seconds"] == settings.round_results_countdown_seconds
    assert state["resultsTimer"]["held"] is False

    await _send(room, "a", "hold_results")

    state = room.room_state_event(for_player_id="b").model_dump(by_alias=True)
    assert state["resultsTimer"]["seconds"] == HOLD_SECONDS
    assert state["resultsTimer"]["held"] is True


async def test_no_deadline_outside_round_results(room: GameRoom) -> None:
    """Only round results carry a countdown."""
    room.metadata.game_phase = GamePhase.DRAWING
    assert room.room_state_event().results_timer is None


async def test_host_hold_broadcasts_the_cap_once(room: GameRoom) -> None:
    """A second hold does not push the deadline out again, so a host cannot stall the room."""
    await _send(room, "a", "hold_results")
    first = room.scheduler.results_timer
    await _send(room, "a", "hold_results")

    timers = _timers(room, "b")
    assert len(timers) == 1
    assert timers[0]["seconds"] == HOLD_SECONDS
    assert timers[0]["held"] is True
    assert room.scheduler.results_timer is first
    assert room.scheduler.is_next_round_pending()


async def test_held_results_still_end_at_the_cap(room: GameRoom, monkeypatch: pytest.MonkeyPatch) -> None:
    """A host who holds and walks away: the next round starts at the cap."""
    monkeypatch.setattr(settings, "round_results_hold_seconds", 0)
    await _send(room, "a", "hold_results")
    await _settle()
    assert _round_starts(room) == 1


async def test_host_next_starts_the_round_now(room: GameRoom) -> None:
    """Next ends a hold at once."""
    await _send(room, "a", "hold_results")
    await _send(room, "a", "advance_round")
    await _settle()
    assert _round_starts(room) == 1


@pytest.mark.parametrize("event_type", ["hold_results", "advance_round"])
async def test_non_host_is_refused(room: GameRoom, event_type: str) -> None:
    """Hold and Next are the host's: anyone else gets permission_error and changes nothing."""
    timer = room.scheduler.results_timer
    await _send(room, "b", event_type)
    await _settle()

    assert _sent(room, "b")[-1]["type"] == PERMISSION_ERROR
    assert room.scheduler.results_timer is timer
    assert _round_starts(room) == 0


async def test_next_racing_the_deadline_starts_one_round(room: GameRoom) -> None:
    """The deadline fires and Next arrives while the round is being dealt: one round, not two."""
    dealing = asyncio.Event()
    release = asyncio.Event()
    dealt: list[bool] = []

    async def slow_start(**_kwargs: object) -> None:
        dealing.set()
        await release.wait()
        dealt.append(True)

    starts = AsyncMock(side_effect=slow_start)
    room.start_round_with_server_cards = starts  # type: ignore[method-assign]
    room.scheduler.schedule_next_round(0)
    await asyncio.wait_for(dealing.wait(), timeout=1)

    await _send(room, "a", "advance_round")
    await _send(room, "a", "hold_results")
    release.set()
    await _settle()

    assert dealt == [True]
    assert starts.await_count == 1
    assert _timers(room, "b") == []


async def test_new_host_can_skip_a_hold(room: GameRoom, monkeypatch: pytest.MonkeyPatch) -> None:
    """The host leaves mid-hold: the deadline stays, the new host gets Next, the old one nothing."""
    monkeypatch.setattr(settings, "host_transfer_delay_ms", 0)
    await _send(room, "a", "hold_results")
    old_host = _session(room, "a")
    await player_lifecycle.remove_player(room, "a", forget_identity=True)
    await _settle()
    assert room.host_id in {"b", "c"}
    assert room.scheduler.is_next_round_pending()
    assert room.scheduler.results_timer is not None
    assert room.scheduler.results_timer.held

    await old_host.handle(json.dumps({"type": "advance_round"}))
    await _settle()
    assert _round_starts(room) == 0

    new_host = room.host_id
    assert new_host is not None
    await _send(room, new_host, "advance_round")
    await _settle()
    assert _round_starts(room) == 1


async def test_leaving_down_to_one_player_mid_hold_ends_the_game(
    room: GameRoom, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The round-end-early rule still applies to a held countdown."""
    monkeypatch.setattr(settings, "game_complete_delay_seconds", 0)
    await _send(room, "a", "hold_results")
    await player_lifecycle.remove_player(room, "c", forget_identity=True)
    await player_lifecycle.remove_player(room, "b", forget_identity=True)
    await _settle()

    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS
    assert room.scheduler.results_timer is None
    assert _round_starts(room) == 0


async def test_last_round_results_cannot_be_held(room: GameRoom, monkeypatch: pytest.MonkeyPatch) -> None:
    """Final results follow the last round after a short, fixed delay: no hold, no Next."""
    monkeypatch.setattr(settings, "game_complete_delay_seconds", 60)
    room.scheduler.cancel_round_tasks()
    room.metadata.current_round = 3
    room.scheduler.schedule_game_complete()

    await _send(room, "a", "hold_results")
    await _send(room, "a", "advance_round")
    await _settle()

    timer = room.room_state_event().results_timer
    assert timer is not None
    assert (timer.seconds, timer.held) == (60, False)
    assert _timers(room, "b") == []
    assert _round_starts(room) == 0


async def test_pause_queued_behind_next_does_not_undo_it(room: GameRoom) -> None:
    """Next, then a Pause handled before the round starts: the round still starts now."""
    await _send(room, "a", "advance_round")
    await _send(room, "a", "hold_results")
    await _settle()

    assert _round_starts(room) == 1
    assert _timers(room, "b") == []
