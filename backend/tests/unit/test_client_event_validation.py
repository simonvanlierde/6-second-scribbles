"""Every client event is validated and budgeted before the server relays it to a room."""

from __future__ import annotations

import json
import time
from typing import TYPE_CHECKING

import pytest
from pydantic import ValidationError

from app.core.config import settings
from app.core.types import GamePhase
from app.rooms import player_lifecycle
from app.rooms.manager import GameRoom, room_manager
from app.rooms.protocol import MAX_DRAWING_CHARS, parse_client_event
from app.rooms.session import RoomWebSocketSession
from tests.constants import DRAWING_DATA_URL, PROTOCOL_ERROR
from tests.support import TestWebSocket, as_websocket, receive_json, send_json

if TYPE_CHECKING:
    from fastapi.testclient import TestClient


async def _seat(room: GameRoom, player_id: str) -> TestWebSocket:
    socket = TestWebSocket()
    await player_lifecycle.add_player(room, player_id, player_id.upper(), as_websocket(socket), rejoin_key="k")
    return socket


async def _session(room: GameRoom, player_id: str) -> RoomWebSocketSession:
    session = RoomWebSocketSession(room, as_websocket(await _seat(room, player_id)))
    session.player_id = player_id
    return session


def _show_wall(room: GameRoom, drawer: str) -> None:
    """Put the room on round results, with `drawer`'s drawing on the wall."""
    room.round_drawings[drawer] = DRAWING_DATA_URL
    room.metadata.game_phase = GamePhase.ROUND_RESULTS


@pytest.mark.parametrize("phase", list(GamePhase))
async def test_draw_stroke_relays_only_a_drawing_and_only_while_drawing(phase: GamePhase) -> None:
    """Extra keys never reach other players, and a drawing outside DRAWING is not relayed."""
    room = GameRoom("RELAY1")
    attacker = await _session(room, "a")
    victim = await _seat(room, "b")
    room.metadata.game_phase = phase
    room.metadata.round_start_time = int(time.time() * 1000)
    victim.sent_texts.clear()

    await attacker.handle(json.dumps({"type": "draw_stroke", "junk": "A" * 60_000, "drawing": DRAWING_DATA_URL}))

    relayed = [json.loads(text) for text in victim.sent_texts]
    expected = [{"type": "draw_stroke", "playerId": "a", "drawing": DRAWING_DATA_URL}]
    assert relayed == (expected if phase == GamePhase.DRAWING else [])


@pytest.mark.parametrize(
    "drawing",
    [
        {"x": 1},
        None,
        "/api/rooms/ABCDEF/status",
        "https://example.org/pixel.png",
        "data:image/svg+xml;base64,PHN2Zz4=",
        "data:text/html;base64,PGI+",
        "data:image/png;base64,<script>",
        "data:image/png;base64," + "A" * MAX_DRAWING_CHARS,
    ],
    ids=["object", "missing", "same-origin url", "remote url", "svg", "html", "not base64", "too long"],
)
def test_draw_stroke_needs_an_image_data_url(drawing: object) -> None:
    """Only a PNG, WebP or JPEG data URL is stored and replayed as a round drawing."""
    payload: dict[str, object] = {"type": "draw_stroke"}
    if drawing is not None:
        payload["drawing"] = drawing
    with pytest.raises(ValidationError):
        parse_client_event(json.dumps(payload))


@pytest.mark.parametrize("bad_id", ["", "x" * 65], ids=["empty", "too long"])
@pytest.mark.parametrize(
    ("payload", "field"),
    [
        ({"type": "join", "name": "Alice", "rejoinKey": "k"}, "playerId"),
        ({"type": "player_ready"}, "playerId"),
        ({"type": "submit_guess", "playerId": "a", "guesses": []}, "targetPlayerId"),
        ({"type": "submit_guess", "targetPlayerId": "b", "guesses": []}, "playerId"),
        ({"type": "initiate_kick"}, "targetPlayerId"),
        ({"type": "cast_kick_vote"}, "targetPlayerId"),
        ({"type": "reaction_send", "reactionKey": "laugh"}, "drawingId"),
        ({"type": "draw_stroke", "drawing": DRAWING_DATA_URL}, "playerId"),
        ({"type": "draw_stroke_partial"}, "playerId"),
        ({"type": "request_game_state"}, "playerId"),
    ],
)
def test_player_ids_are_never_empty_or_oversized(payload: dict[str, object], field: str, bad_id: str) -> None:
    """An empty id would read as "not joined" in the session; a long one bloats every relay."""
    with pytest.raises(ValidationError):
        parse_client_event(json.dumps({**payload, field: bad_id}))


async def test_non_draw_events_are_budgeted_per_connection(monkeypatch: pytest.MonkeyPatch) -> None:
    """A burst of reactions relays at most one window's budget; the rest are dropped."""
    monkeypatch.setattr(settings, "ws_event_window_seconds", 60)  # one window, however slow the host
    room = GameRoom("RELAY2")
    attacker = await _session(room, "a")
    victim = await _seat(room, "b")
    _show_wall(room, "b")
    victim.sent_texts.clear()

    for _ in range(200):
        await attacker.handle(json.dumps({"type": "reaction_send", "drawingId": "b", "reactionKey": "laugh"}))

    relayed = [json.loads(text)["type"] for text in victim.sent_texts]
    assert relayed == ["reaction_received"] * settings.ws_event_messages_per_window


async def test_reaction_to_someone_not_in_the_room_is_dropped() -> None:
    """A reaction names the drawing by its player, so an id outside the room is not relayed."""
    room = GameRoom("RELAY3")
    attacker = await _session(room, "a")
    victim = await _seat(room, "b")
    _show_wall(room, "b")
    victim.sent_texts.clear()

    await attacker.handle(json.dumps({"type": "reaction_send", "drawingId": "nobody", "reactionKey": "laugh"}))

    assert victim.sent_texts == []


@pytest.mark.parametrize("spectator", [False, True], ids=["player", "spectator"])
@pytest.mark.parametrize("phase", list(GamePhase))
async def test_reactions_relay_only_on_the_round_results_wall(phase: GamePhase, *, spectator: bool) -> None:
    """A reaction outside round results, or to a drawing not on the wall, is not relayed."""
    room = GameRoom("RELAY5")
    victim = await _seat(room, "b")
    await _seat(room, "c")  # in the room, but drew nothing this round
    _show_wall(room, "b")
    room.metadata.game_phase = phase
    if spectator:
        reactor = RoomWebSocketSession(room, as_websocket(TestWebSocket()))
        await reactor.handle(json.dumps({"type": "watch"}))
    else:
        reactor = await _session(room, "a")
    victim.sent_texts.clear()

    for drawing_id in ("b", "c"):
        await reactor.handle(json.dumps({"type": "reaction_send", "drawingId": drawing_id, "reactionKey": "laugh"}))

    relayed = [json.loads(text)["drawingId"] for text in victim.sent_texts]
    assert relayed == (["b"] if phase == GamePhase.ROUND_RESULTS else [])


def test_join_with_empty_player_id_gets_no_seat(test_client: TestClient) -> None:
    """A join with playerId "" is refused, so it cannot leave a ghost seat that pins the room open."""
    with test_client.websocket_connect("/ws/GHOST1") as ws:
        send_json(ws, {"type": "join", "playerId": "", "name": "x", "rejoinKey": "k"})
        reply = receive_json(ws)
    assert (reply["type"], reply["error"]) == (PROTOCOL_ERROR, "invalid_payload")
    room = room_manager.get_room("GHOST1")
    assert room is None or not room.players


async def test_reaction_burst_does_not_starve_game_events(monkeypatch: pytest.MonkeyPatch) -> None:
    """Reactions have their own budget, so a tap burst never drops a leave, ready or vote."""
    monkeypatch.setattr(settings, "ws_event_window_seconds", 60)  # one window, however slow the host
    room = GameRoom("RELAY4")
    player = await _session(room, "a")
    await _seat(room, "b")
    _show_wall(room, "b")

    for _ in range(200):
        await player.handle(json.dumps({"type": "reaction_send", "drawingId": "b", "reactionKey": "laugh"}))
    await player.handle(json.dumps({"type": "leave"}))

    assert list(room.players) == ["b"]
