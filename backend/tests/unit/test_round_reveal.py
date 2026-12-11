"""Each drawing's prompt and guesses are revealed once guessing ends, and never before."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, cast
from unittest.mock import AsyncMock, patch

import pytest

from app.categories import service as category_service
from app.core.avatar import AVATAR_COLOR_TOKENS
from app.core.config import settings
from app.core.types import GamePhase
from app.rooms import player_lifecycle, rounds
from app.rooms.manager import GameRoom
from app.rooms.protocol import encode_ws_message
from app.rooms.state import PlayerPromptAssignmentState
from app.scoring import GuessTarget
from tests.support import as_websocket

if TYPE_CHECKING:
    from collections.abc import Callable

    from tests.support import TestWebSocket

ANNA, BEN, CLEO = "anna", "ben", "cleo"
KITCHEN = "Kitchen"
# Distinct words, so a leak shows up as a plain substring of the serialized snapshot.
CARDS = {
    ANNA: ("Mythical", [11, 12], ["dragon", "unicorn"]),
    BEN: (KITCHEN, [21, 22], ["whisk", "kettle"]),
    CLEO: ("Weather", [31, 32], ["tornado", "rainbow"]),
}
SECRETS = ["dragon", "unicorn", "whisk", "kettle", "tornado", "rainbow", "Mythical", "Kitchen", "Weather"]
GUESSES = ["lizard", "unicorn", "   "]
PLAYER, SPECTATOR = "player", "spectator"
ROUND_COMPLETE_FIELD = "roundComplete"


def _targets(_db: object, *, category_id: int, **_kwargs: object) -> category_service.LocalizedScoringTargets:
    _category, item_ids, items = next(card for card in CARDS.values() if card[1][0] // 10 == category_id)
    return category_service.LocalizedScoringTargets(
        category_id=category_id,
        category_name="",
        locale="en",
        targets=[GuessTarget(item_id=i, label=label, aliases=[]) for i, label in zip(item_ids, items, strict=True)],
    )


def _cards() -> dict[str, PlayerPromptAssignmentState]:
    return {
        pid: PlayerPromptAssignmentState(category_id=ids[0] // 10, category=name, item_ids=ids, items=items)
        for pid, (name, ids, items) in CARDS.items()
    }


@pytest.fixture
async def room(make_ws: Callable[..., TestWebSocket]) -> GameRoom:
    """Three players: Anna guesses Ben's drawing, Ben guesses Cleo's, Cleo submits nothing."""
    room = GameRoom("REVEAL")
    for pid in CARDS:
        await player_lifecycle.add_player(room, pid, pid.title(), as_websocket(make_ws()))
    room.metadata.max_rounds = 1
    return room


def _snapshots(room: GameRoom) -> dict[str, str]:
    """The room_state a reconnecting player, and a spectator, would get now."""
    return {
        PLAYER: encode_ws_message(room.room_state_event(for_player_id=ANNA)),
        SPECTATOR: encode_ws_message(room.room_state_event()),
    }


async def _play_round(room: GameRoom, seen: dict[GamePhase, dict[str, str]]) -> None:
    seen[GamePhase.LOBBY] = _snapshots(room)
    rounds.start_round(room, round_number=1, cards=_cards())
    for pid in CARDS:
        room.round_drawings[pid] = f"data:image/png;base64,{pid}"
    seen[GamePhase.DRAWING] = _snapshots(room)
    rounds.start_guessing(room)
    room.metadata.guess_targets = {ANNA: BEN, BEN: CLEO, CLEO: ANNA}
    rounds.record_guess_submission(room, player_id=ANNA, target_player_id=BEN, guesses=["kettle", "spoon"])
    rounds.record_guess_submission(room, player_id=BEN, target_player_id=CLEO, guesses=GUESSES)
    seen[GamePhase.GUESSING] = _snapshots(room)
    with patch.object(category_service, "get_localized_scoring_targets", AsyncMock(side_effect=_targets)):
        await room.score_and_broadcast_round()
    room.scheduler.cancel_round_tasks()
    seen[GamePhase.ROUND_RESULTS] = _snapshots(room)
    await room.broadcast(rounds.game_complete_event(room))
    seen[GamePhase.FINAL_RESULTS] = _snapshots(room)


def _sent(room: GameRoom, pid: str, event_type: str) -> dict:
    sent = cast("TestWebSocket", room.players[pid].websocket).sent_texts
    return next(m for m in map(json.loads, sent) if m["type"] == event_type)


async def test_round_complete_reveals_every_card_with_its_guesses(room: GameRoom) -> None:
    """One entry per card, a drawing nobody guessed included; matches flagged on both sides."""
    await _play_round(room, {})

    reveal = {entry["playerId"]: entry for entry in _sent(room, CLEO, "round_complete")["reveal"]}

    assert reveal[BEN] == {
        "playerId": BEN,
        "name": "Ben",
        "color": "var(--avatar-2)",
        "category": KITCHEN,
        "items": [{"text": "whisk", "matched": False}, {"text": "kettle", "matched": True}],
        "guesserId": ANNA,
        "guesses": [{"text": "kettle", "matched": True}, {"text": "spoon", "matched": False}],
    }
    # Blank guesses are dropped.
    assert reveal[CLEO]["guesses"] == [{"text": "lizard", "matched": False}, {"text": "unicorn", "matched": False}]
    # Cleo was assigned Anna's drawing but submitted nothing.
    assert reveal[ANNA]["guesserId"] == CLEO
    assert reveal[ANNA]["guesses"] == []
    assert reveal[ANNA]["items"] == [{"text": "dragon", "matched": False}, {"text": "unicorn", "matched": False}]


async def test_gallery_and_reconnect_carry_the_reveal(room: GameRoom) -> None:
    """A reconnect during round results restores the results; the gallery keeps each drawing's reveal."""
    seen: dict[GamePhase, dict[str, str]] = {}
    await _play_round(room, seen)

    for snapshot in map(json.loads, seen[GamePhase.ROUND_RESULTS].values()):
        assert snapshot[ROUND_COMPLETE_FIELD]["reveal"] == _sent(room, ANNA, "round_complete")["reveal"]
        gallery = {entry["playerId"]: entry for entry in snapshot["drawingHistory"]}
        assert gallery[BEN]["guesses"] == [{"text": "kettle", "matched": True}, {"text": "spoon", "matched": False}]
        assert gallery[BEN]["category"] == KITCHEN
    final = json.loads(seen[GamePhase.FINAL_RESULTS][SPECTATOR])
    assert ROUND_COMPLETE_FIELD not in final
    assert {entry["category"] for entry in final["drawingHistory"]} == {"Mythical", KITCHEN, "Weather"}


@pytest.mark.parametrize("phase", [GamePhase.LOBBY, GamePhase.DRAWING, GamePhase.GUESSING])
@pytest.mark.parametrize("viewer", [PLAYER, SPECTATOR])
async def test_nothing_is_revealed_before_guessing_ends(room: GameRoom, phase: GamePhase, viewer: str) -> None:
    """No room_state before round results holds another player's prompt or any guess."""
    seen: dict[GamePhase, dict[str, str]] = {}
    await _play_round(room, seen)
    snapshot = seen[phase][viewer]
    # Anna's own card is hers to see while the round runs.
    own = {"Mythical", "dragon", "unicorn"} if viewer == PLAYER and phase != GamePhase.LOBBY else set()

    leaked = [word for word in [*SECRETS, "kettle", "spoon", "lizard"] if word in snapshot and word not in own]

    assert leaked == []
    assert ROUND_COMPLETE_FIELD not in snapshot


async def test_next_round_hides_the_previous_round_results(room: GameRoom) -> None:
    """Once the next round starts, room_state drops the last round_complete but keeps the gallery."""
    room.metadata.max_rounds = 2
    await _play_round(room, {})
    rounds.start_round(room, round_number=2, cards=_cards())

    snapshot = json.loads(encode_ws_message(room.room_state_event()))

    assert ROUND_COMPLETE_FIELD not in snapshot
    assert {entry["round"] for entry in snapshot["drawingHistory"]} == {1}


async def test_round_results_end_at_a_server_deadline(room: GameRoom) -> None:
    """round_complete is followed by the countdown the server will act on; here, to the final results."""
    await _play_round(room, {})

    sent = [json.loads(text)["type"] for text in cast("TestWebSocket", room.players[ANNA].websocket).sent_texts]
    assert sent.index("round_complete") < sent.index("results_timer")
    timer = _sent(room, ANNA, "results_timer")
    assert (timer["seconds"], timer["held"]) == (settings.game_complete_delay_seconds, False)


async def test_gallery_keeps_a_colour_for_a_drawer_who_left(room: GameRoom) -> None:
    """The gallery entry of a drawer gone before scoring still carries an avatar colour token."""
    rounds.start_round(room, round_number=1, cards=_cards())
    for pid in CARDS:
        room.round_drawings[pid] = f"data:image/png;base64,{pid}"
    rounds.start_guessing(room)
    del room.players[CLEO]
    with patch.object(category_service, "get_localized_scoring_targets", AsyncMock(side_effect=_targets)):
        await room.score_and_broadcast_round()

    colours = {entry.player_id: entry.color for entry in room.drawing_history}
    assert colours[CLEO] in AVATAR_COLOR_TOKENS
