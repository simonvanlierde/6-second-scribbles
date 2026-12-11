"""The crowd-favorite award: the drawing(s) with the most reactions over the game."""

from __future__ import annotations

import json

import pytest

from app.core.types import GamePhase
from app.rooms import player_lifecycle, rounds
from app.rooms.manager import GameRoom
from app.rooms.protocol import encode_ws_message
from app.rooms.session import RoomWebSocketSession
from tests.support import TestWebSocket, as_websocket

ANNA, BEN, CLEO = "anna", "ben", "cleo"


async def _session(room: GameRoom, player_id: str) -> RoomWebSocketSession:
    socket = TestWebSocket()
    await player_lifecycle.add_player(room, player_id, player_id.title(), as_websocket(socket), rejoin_key=player_id)
    session = RoomWebSocketSession(room, as_websocket(socket))
    session.player_id = player_id
    return session


async def _react(session: RoomWebSocketSession, drawing_id: str, key: str = "laugh") -> None:
    await session.handle(json.dumps({"type": "reaction_send", "drawingId": drawing_id, "reactionKey": key}))


def _show_round(room: GameRoom, round_number: int, drawers: tuple[str, ...] = (ANNA, BEN, CLEO)) -> None:
    """Put the room on round results for a round in which ``drawers`` drew something."""
    rounds.start_round(room, round_number=round_number, cards={})
    for pid in drawers:
        room.round_drawings[pid] = f"data:image/png;base64,{pid}{round_number}"
    room.metadata.game_phase = GamePhase.ROUND_RESULTS


def _favorites(room: GameRoom) -> list[dict[str, object]]:
    event = json.loads(encode_ws_message(rounds.game_complete_event(room)))
    return event["crowdFavorites"]


@pytest.fixture
async def sessions() -> dict[str, RoomWebSocketSession]:
    """Anna, Ben and Cleo, each with a session that can send reactions."""
    room = GameRoom("CROWD1")
    return {pid: await _session(room, pid) for pid in (ANNA, BEN, CLEO)}


async def test_one_reaction_per_sender_per_key_and_never_your_own(sessions: dict[str, RoomWebSocketSession]) -> None:
    """Repeated taps and self-reactions are relayed but not counted; each other key counts once."""
    room = sessions[ANNA].room
    _show_round(room, 1)
    for _ in range(5):
        await _react(sessions[BEN], ANNA)
    await _react(sessions[BEN], ANNA, "art")
    for _ in range(3):
        await _react(sessions[CLEO], CLEO)
    await _react(sessions[ANNA], CLEO)

    assert _favorites(room) == [{"playerId": ANNA, "round": 1, "reactions": 2}]


@pytest.mark.parametrize("phase", [GamePhase.LOBBY, GamePhase.DRAWING, GamePhase.GUESSING, GamePhase.FINAL_RESULTS])
async def test_reactions_count_only_on_the_round_results_wall(
    sessions: dict[str, RoomWebSocketSession], phase: GamePhase
) -> None:
    """Reactions sent before the wall or after the game ends do not count."""
    room = sessions[ANNA].room
    _show_round(room, 1)
    room.metadata.game_phase = phase
    await _react(sessions[BEN], ANNA)

    assert _favorites(room) == []


async def test_a_card_left_blank_cannot_win(sessions: dict[str, RoomWebSocketSession]) -> None:
    """Reactions to a player who drew nothing this round do not count."""
    room = sessions[ANNA].room
    _show_round(room, 1, drawers=(BEN,))
    await _react(sessions[BEN], ANNA)
    await _react(sessions[CLEO], ANNA)

    assert _favorites(room) == []


async def test_ties_across_rounds_all_win_in_round_then_seat_order(sessions: dict[str, RoomWebSocketSession]) -> None:
    """Every drawing tied for the most reactions wins; a drawing is counted per round, not per drawer."""
    room = sessions[ANNA].room
    _show_round(room, 1)
    await _react(sessions[ANNA], CLEO)
    await _react(sessions[BEN], CLEO)
    await _react(sessions[ANNA], BEN, "shock")
    _show_round(room, 2)
    await _react(sessions[CLEO], BEN)
    await _react(sessions[BEN], ANNA)
    await _react(sessions[CLEO], ANNA, "think")

    assert _favorites(room) == [
        {"playerId": CLEO, "round": 1, "reactions": 2},
        {"playerId": ANNA, "round": 2, "reactions": 2},
    ]


async def test_tally_survives_a_reconnect_and_reaches_its_room_state(
    sessions: dict[str, RoomWebSocketSession],
) -> None:
    """A reconnecting sender cannot count twice, and the snapshot after a reconnect carries the award."""
    room = sessions[ANNA].room
    _show_round(room, 1)
    await _react(sessions[BEN], ANNA)
    await _react(sessions[CLEO], ANNA)
    await player_lifecycle.disconnect_player(room, BEN)
    ben_again = await _session(room, BEN)
    await _react(ben_again, ANNA)
    assert json.loads(encode_ws_message(room.room_state_event(for_player_id=BEN)))["crowdFavorites"] == []

    game_complete = json.loads(encode_ws_message(rounds.game_complete_event(room)))
    snapshot = json.loads(encode_ws_message(room.room_state_event(for_player_id=BEN)))

    expected = [{"playerId": ANNA, "round": 1, "reactions": 2}]
    assert game_complete["crowdFavorites"] == expected
    assert snapshot["crowdFavorites"] == expected


async def test_a_new_game_starts_a_fresh_tally(sessions: dict[str, RoomWebSocketSession]) -> None:
    """Back to the lobby or a rematch forgets the last game's reactions."""
    room = sessions[ANNA].room
    _show_round(room, 1)
    await _react(sessions[BEN], ANNA)
    rounds.reset_game(room)

    assert _favorites(room) == []


async def test_more_people_beat_one_person_tapping_every_reaction(sessions: dict[str, RoomWebSocketSession]) -> None:
    """Two people reacting once outrank one person sending all five reaction keys."""
    room = sessions[ANNA].room
    _show_round(room, 1)
    for key in ("laugh", "shock", "art", "mind-blown", "think"):
        await _react(sessions[BEN], ANNA, key)
    await _react(sessions[ANNA], CLEO)
    await _react(sessions[BEN], CLEO)
    assert _favorites(room) == [{"playerId": CLEO, "round": 1, "reactions": 2}]


async def test_spectator_reactions_do_not_vote(sessions: dict[str, RoomWebSocketSession]) -> None:
    """Spectators react on the wall, but one person with many spectator tabs cannot pick the favorite."""
    room = sessions[ANNA].room
    _show_round(room, 1)
    for _ in range(3):
        spectator = RoomWebSocketSession(room, as_websocket(TestWebSocket()))
        await spectator.handle(json.dumps({"type": "watch"}))
        await _react(spectator, BEN)
    await _react(sessions[CLEO], ANNA)

    assert _favorites(room) == [{"playerId": ANNA, "round": 1, "reactions": 1}]
