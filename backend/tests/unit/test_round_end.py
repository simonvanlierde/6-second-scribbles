"""A game ends when fewer than two players can play on, and leavers keep the points they earned.

The rule: a phase keeps running while players are only dropped (they can rejoin);
when it ends with fewer than two connected, or the last other player leaves or is
kicked, the game shows its final results with reason ``not_enough_players``.
"""

import asyncio
import json
import time
from typing import TYPE_CHECKING, cast
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import TimeoutError as PoolTimeoutError

from app.categories import service as category_service
from app.categories.service import LocalizedScoringTargets
from app.core.config import settings
from app.core.types import GamePhase
from app.rooms import actions, player_lifecycle, rounds
from app.rooms.manager import GameRoom
from app.rooms.protocol import JoinEvent
from app.rooms.session import RoomWebSocketSession
from app.rooms.state import PlayerPromptAssignmentState
from app.scoring import GuessTarget
from tests.constants import JOIN_ERROR, ROOM_STATE
from tests.support import TestWebSocket, as_websocket

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator

NOT_ENOUGH = "not_enough_players"
GAME_COMPLETE = "game_complete"
CARD = PlayerPromptAssignmentState(category_id=1, category="Pets", item_ids=[1], items=["cat"])


@pytest.fixture
async def room(monkeypatch: pytest.MonkeyPatch) -> AsyncGenerator[GameRoom]:
    """A room mid-game (round 1 of 3) with players a, b and c, timers shortened."""
    monkeypatch.setattr(settings, "game_complete_delay_seconds", 0)
    monkeypatch.setattr(settings, "final_results_restart_seconds", 60)
    room = GameRoom("ENDS01")
    for pid in ("a", "b", "c"):
        await player_lifecycle.add_player(room, pid, pid.upper(), as_websocket(TestWebSocket()))
    rounds.configure_game(room, drawing_time_limit=30, guessing_time_limit=60, difficulty=None, max_rounds=3)
    yield room
    await room.scheduler.shutdown()


def _sent(room: GameRoom, player_id: str) -> list[dict[str, object]]:
    websocket = cast("TestWebSocket", room.players[player_id].websocket)
    return [json.loads(text) for text in websocket.sent_texts]


def _last(room: GameRoom, player_id: str) -> tuple[object, object]:
    """Type and game phase of the last message a player got."""
    message = _sent(room, player_id)[-1]
    return message["type"], message.get("gamePhase")


def _game_complete(room: GameRoom, player_id: str) -> dict[str, object] | None:
    return next((m for m in _sent(room, player_id) if m["type"] == GAME_COMPLETE), None)


async def _settle() -> None:
    """Let background tasks (auto scoring, the zero-delay game_complete) run."""
    for _ in range(5):
        await asyncio.sleep(0)


def _join(player_id: str) -> JoinEvent:
    return JoinEvent.model_validate({"type": "join", "playerId": player_id, "name": player_id, "rejoinKey": "k"})


def _start_drawing(room: GameRoom) -> None:
    rounds.start_round(room, round_number=1, cards=dict.fromkeys(room.players, CARD))


def _patch_targets(monkeypatch: pytest.MonkeyPatch) -> None:
    async def targets(*_args: object, **_kwargs: object) -> LocalizedScoringTargets:
        return LocalizedScoringTargets(1, "Pets", [GuessTarget(1, "cat", [])], "en")

    monkeypatch.setattr(category_service, "get_localized_scoring_targets", targets)

    class _Session:
        async def __aenter__(self) -> None:
            return None

        async def __aexit__(self, *_exc: object) -> None:
            return None

    monkeypatch.setattr("app.rooms.manager.get_session_maker", lambda: _Session)


# ---------- A failed deal never strands the room ----------


@pytest.mark.parametrize(
    "error",
    [
        HTTPException(status_code=404, detail="Category not found"),
        OSError("connection reset"),
        PoolTimeoutError("QueuePool limit reached"),
    ],
    ids=["http", "os", "pool-timeout"],
)
async def test_failed_deal_mid_game_ends_the_game(room: GameRoom, error: Exception) -> None:
    """Round 2's deal fails: the room shows final results instead of sitting in ROUND_RESULTS."""
    room.metadata.game_phase = GamePhase.ROUND_RESULTS
    room.metadata.current_round = 1
    room._build_server_round_assignments = AsyncMock(side_effect=error)  # type: ignore[method-assign]  # noqa: SLF001

    await room.start_round_with_server_cards(round_number=2)
    await _settle()

    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS
    assert room.scheduler.is_restart_pending()
    event = _game_complete(room, "a")
    assert event is not None
    assert event.get("reason") is None
    assert _last(room, "a") == (ROOM_STATE, GamePhase.FINAL_RESULTS.value)


@pytest.mark.parametrize("error", [OSError("connection reset"), PoolTimeoutError("pool")], ids=["os", "pool-timeout"])
async def test_failed_first_deal_returns_to_the_lobby(room: GameRoom, error: Exception) -> None:
    """Round 1 never started, so a failed deal leaves the room in the lobby with a matching room_state."""
    room._build_server_round_assignments = AsyncMock(side_effect=error)  # type: ignore[method-assign]  # noqa: SLF001

    await room.start_round_with_server_cards(round_number=1)

    assert room.metadata.game_phase == GamePhase.LOBBY
    assert _last(room, "a") == (ROOM_STATE, GamePhase.LOBBY.value)


# ---------- Fewer than two connected players ends the game ----------


async def test_guessing_never_starts_for_a_lone_player(room: GameRoom) -> None:
    """Drawing ends with one player connected: no empty guessing phase, final results at once."""
    _start_drawing(room)
    room.players["b"].connected = False
    room.players["c"].connected = False

    await room.enter_guessing()
    await _settle()

    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS
    event = _game_complete(room, "a")
    assert event is not None
    assert event["reason"] == NOT_ENOUGH


async def test_last_other_player_leaving_during_guessing_scores_and_ends(
    room: GameRoom,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The guessing phase ends within a second of the leave, and the round's guesses still count."""
    _patch_targets(monkeypatch)
    await player_lifecycle.remove_player(room, "c", forget_identity=True)
    _start_drawing(room)
    await room.enter_guessing()
    guesser, drawer = next(iter(room.metadata.guess_targets.items()))
    rounds.record_guess_submission(room, player_id=guesser, target_player_id=drawer, guesses=["cat"])

    await asyncio.wait_for(player_lifecycle.remove_player(room, drawer, forget_identity=True), timeout=1)
    await _settle()

    sent = _sent(room, guesser)
    types = [m["type"] for m in sent]
    assert types.index("round_complete") < types.index(GAME_COMPLETE)
    assert _game_complete(room, guesser) == {
        "type": GAME_COMPLETE,
        "finalScores": {guesser: 10, drawer: 0, "c": 0},
        "winner": guesser,
        "reason": NOT_ENOUGH,
        "crowdFavorites": [],
    }


@pytest.mark.parametrize("phase", [GamePhase.DRAWING, GamePhase.ROUND_RESULTS])
async def test_last_other_player_leaving_ends_the_game(room: GameRoom, phase: GamePhase) -> None:
    """Leaving or being kicked down to one player ends drawing or the results countdown at once."""
    await player_lifecycle.remove_player(room, "c", forget_identity=True)
    _start_drawing(room)
    if phase == GamePhase.ROUND_RESULTS:
        room.metadata.game_phase = GamePhase.ROUND_RESULTS
        room.scheduler.schedule_next_round(60)

    await player_lifecycle.remove_player(room, "b", forget_identity=True)
    await _settle()

    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS
    assert not room.scheduler.is_next_round_pending()
    event = _game_complete(room, "a")
    assert event is not None
    assert event["reason"] == NOT_ENOUGH


async def test_a_drop_keeps_the_phase_running(room: GameRoom) -> None:
    """A dropped phone can come back: the phase keeps its timer instead of ending the game."""
    await player_lifecycle.remove_player(room, "c", forget_identity=True)
    _start_drawing(room)

    await player_lifecycle.disconnect_player(room, "b")

    assert room.metadata.game_phase == GamePhase.DRAWING
    assert _game_complete(room, "a") is None


async def test_scored_round_with_one_player_left_ends_instead_of_dealing(
    room: GameRoom,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """After scoring with one player connected, final results follow instead of the next round."""
    _patch_targets(monkeypatch)
    _start_drawing(room)
    await room.enter_guessing()
    room.players["b"].connected = False
    room.players["c"].connected = False

    await room.score_and_broadcast_round()
    await _settle()

    assert not room.scheduler.is_next_round_pending()
    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS
    event = _game_complete(room, "a")
    assert event is not None
    assert event["reason"] == NOT_ENOUGH


async def test_round_never_starts_with_one_player(room: GameRoom) -> None:
    """The start delay or results countdown ends with one connected player: no new round is dealt."""
    room.metadata.game_phase = GamePhase.ROUND_RESULTS
    room.metadata.current_round = 1
    room.players["b"].connected = False
    room.players["c"].connected = False
    deal = AsyncMock(return_value={})
    room._build_server_round_assignments = deal  # type: ignore[method-assign]  # noqa: SLF001

    await room.start_round_with_server_cards(round_number=2)

    deal.assert_not_awaited()
    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS
    event = _game_complete(room, "a")
    assert event is not None
    assert event["reason"] == NOT_ENOUGH


async def test_first_round_never_starts_with_one_player(room: GameRoom) -> None:
    """A player leaves during the start delay: the room stays in the lobby."""
    await player_lifecycle.remove_player(room, "b", forget_identity=True)
    await player_lifecycle.remove_player(room, "c", forget_identity=True)
    deal = AsyncMock(return_value={})
    room._build_server_round_assignments = deal  # type: ignore[method-assign]  # noqa: SLF001

    await room.start_round_with_server_cards(round_number=1)

    deal.assert_not_awaited()
    assert _last(room, "a") == (ROOM_STATE, GamePhase.LOBBY.value)


# ---------- Leavers' points ----------


@pytest.mark.parametrize("kicked", [False, True], ids=["left", "kicked"])
async def test_guesser_keeps_points_when_the_drawer_leaves(
    room: GameRoom,
    monkeypatch: pytest.MonkeyPatch,
    *,
    kicked: bool,
) -> None:
    """A right guess at a departed drawer's drawing still scores; the drawer earns nothing after leaving."""
    _patch_targets(monkeypatch)
    room.metadata.player_scores = {"a": 0, "b": 20, "c": 0}
    _start_drawing(room)
    room.metadata.start_guessing({"a": "b", "b": "c", "c": "a"}, started_at=int(time.time() * 1000))
    rounds.record_guess_submission(room, player_id="a", target_player_id="b", guesses=["cat"])
    if kicked:
        room.kicked_ids.add("b")

    await player_lifecycle.remove_player(room, "b", forget_identity=True)
    event = await rounds.score_round(room, AsyncMock())

    assert room.metadata.player_scores == {"a": 10, "b": 20, "c": 0}
    assert [(r.player_id, r.target_player_id, r.points_earned) for r in event.results] == [("a", "b", 10)]


async def test_a_player_who_left_keeps_name_and_colour_in_highlights_reveal_and_gallery(
    room: GameRoom,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A drawer who left before scoring keeps their name and colour in the highlights, reveal and gallery."""
    leaver = "a"
    colour = room.players[leaver].color
    _patch_targets(monkeypatch)
    _start_drawing(room)
    room.round_drawings[leaver] = "data:image/png;base64,AA=="
    room.metadata.start_guessing({"a": "b", "b": "c", "c": "a"}, started_at=int(time.time() * 1000))
    rounds.record_guess_submission(room, player_id=leaver, target_player_id="b", guesses=["cat"])

    await player_lifecycle.remove_player(room, leaver, forget_identity=True)
    await room.score_and_broadcast_round()

    event = room.last_round_complete
    assert event is not None
    assert event.highlights is not None
    best = event.highlights.best_guesser
    assert best is not None
    assert best.player_id == leaver
    gallery = next(entry for entry in room.drawing_history if entry.player_id == leaver)
    reveal = next(entry for entry in event.reveal if entry.player_id == leaver)
    assert best.color == gallery.color == reveal.color == colour
    assert best.name == gallery.name == reveal.name == leaver.upper()


@pytest.mark.parametrize("kicked", [False, True], ids=["left", "kicked"])
async def test_a_removed_player_cannot_rejoin_the_round(room: GameRoom, *, kicked: bool) -> None:
    """Keeping the leaver's card for scoring must not let them back into the round."""
    _start_drawing(room)
    if kicked:
        room.kicked_ids.add("b")
    await player_lifecycle.remove_player(room, "b", forget_identity=True)
    websocket = TestWebSocket()
    session = RoomWebSocketSession(room, as_websocket(websocket))

    await actions.handle_join(session, _join("b"))

    assert set(room.players) == {"a", "c"}
    assert json.loads(websocket.sent_texts[-1])["type"] == JOIN_ERROR


async def test_a_dropped_player_still_rejoins_the_round(room: GameRoom) -> None:
    """Control: a dropped (not removed) participant gets back into the round."""
    _start_drawing(room)
    await player_lifecycle.disconnect_player(room, "b")
    session = RoomWebSocketSession(room, as_websocket(TestWebSocket()))

    await actions.handle_join(session, _join("b"))

    assert room.players["b"].connected


async def test_a_leave_while_the_round_is_dealt_leaves_no_drawing_timer(
    room: GameRoom,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The last other player leaves while start_round is still being sent: the game stays over."""
    await player_lifecycle.remove_player(room, "c", forget_identity=True)
    room._build_server_round_assignments = AsyncMock(return_value=dict.fromkeys(room.players, CARD))  # type: ignore[method-assign]  # noqa: SLF001
    sending = asyncio.Event()
    release = asyncio.Event()

    async def slow_send(*_args: object) -> None:
        sending.set()
        await release.wait()

    monkeypatch.setattr(room, "send_round_start", slow_send)
    deal = asyncio.create_task(room.start_round_with_server_cards(round_number=1))
    await sending.wait()

    await player_lifecycle.remove_player(room, "b", forget_identity=True)
    release.set()
    await deal
    assert room.scheduler._guessing_start_task is not None  # noqa: SLF001
    # The drawing timer armed after the leave fires later, over the final results.
    await room.enter_guessing()

    assert room.metadata.game_phase == GamePhase.FINAL_RESULTS
