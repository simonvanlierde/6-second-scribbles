"""Fast websocket flow tests that do not require real Postgres or Redis."""
# spell-checker: ignore VKICK, NOHOSTK

from __future__ import annotations

import time
from contextlib import ExitStack
from typing import TYPE_CHECKING, cast

import pytest

from app.core.config import settings
from app.core.types import GamePhase
from app.rooms.manager import room_manager
from app.rooms.player_lifecycle import MAX_ABSENT_BINDINGS
from tests.constants import (
    ALICE,
    BOB,
    CHARLIE,
    DRAWING_DATA_URL,
    GAME_IN_PROGRESS,
    HOST_CANNOT_BE_VOTE_KICKED_ERROR,
    IDENTITY_CONFLICT,
    JOIN_ERROR,
    KICK_ERROR,
    KICK_VOTE_STARTED,
    KICK_VOTE_UPDATED,
    MEDIUM,
    PLAYER_1,
    PLAYER_2,
    PLAYER_3,
    PLAYER_JOINED,
    PLAYER_KICKED,
    PROTOCOL_ERROR,
    READY_STATUS,
    ROOM_STATE,
    ROUND_COMPLETE,
    SEATS_BUSY,
    START_GAME,
    START_GUESSING,
    START_ROUND,
    VOTE_KICK_PUBLIC_ONLY_ERROR,
)
from tests.support import JoinedPlayer, join_player, joined_players, receive_json, send_json

if TYPE_CHECKING:
    from fastapi.testclient import TestClient
    from starlette.testclient import WebSocketTestSession


@pytest.mark.usefixtures("dealt_cards")
def test_full_game_flow(test_client: TestClient) -> None:
    """End-to-end game flow covers start, draw, ready, guessing, and scoring."""
    with joined_players(
        test_client,
        "GAME01",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)],
    ) as (ws1, ws2):
        send_json(ws1, {"type": START_GAME, "difficulty": MEDIUM, "rounds": 1, "drawingTimeLimit": 15})
        start_messages = (receive_json(ws1), receive_json(ws2))
        assert [message["type"] for message in start_messages] == [START_GAME, START_GAME]

        round_messages = (receive_json(ws1), receive_json(ws2))
        assert round_messages[0]["type"] == START_ROUND
        assert round_messages[1]["type"] == START_ROUND
        assert cast("int", round_messages[0]["roundStartTime"]) > 0
        # Each player sees only their own prompts, never the other players'.
        assert list(cast("dict[str, object]", round_messages[0]["cards"])) == [PLAYER_1]
        assert list(cast("dict[str, object]", round_messages[1]["cards"])) == [PLAYER_2]

        # A forged sender id: the relay must carry the real one, and nothing but the drawing.
        send_json(ws1, {"type": "draw_stroke", "playerId": PLAYER_2, "drawing": DRAWING_DATA_URL})
        expected = {"type": "draw_stroke", "playerId": PLAYER_1, "drawing": DRAWING_DATA_URL}
        assert [receive_json(ws1), receive_json(ws2)] == [expected, expected]

        send_json(ws1, {"type": "player_ready", "playerId": PLAYER_1})
        ready_messages = (receive_json(ws1), receive_json(ws2))
        assert ready_messages[0] == {"type": READY_STATUS, "readyCount": 1, "totalPlayers": 2}
        assert ready_messages[1] == {"type": READY_STATUS, "readyCount": 1, "totalPlayers": 2}

        send_json(ws2, {"type": "player_ready", "playerId": PLAYER_2})
        ready_then_guessing = [receive_json(ws1), receive_json(ws1), receive_json(ws2), receive_json(ws2)]
        assert [message["type"] for message in ready_then_guessing].count(READY_STATUS) == 2
        assert [message["type"] for message in ready_then_guessing].count(START_GUESSING) == 2

        send_json(
            ws1,
            {
                "type": "submit_guess",
                "playerId": PLAYER_1,
                "targetPlayerId": PLAYER_2,
                "guesses": ["pizza", "burger"],
            },
        )
        send_json(
            ws2,
            {
                "type": "submit_guess",
                "playerId": PLAYER_2,
                "targetPlayerId": PLAYER_1,
                "guesses": ["cat", "dog"],
            },
        )

        round_complete = (receive_json(ws1), receive_json(ws2))
        assert round_complete[0]["type"] == ROUND_COMPLETE
        assert round_complete[1]["type"] == ROUND_COMPLETE
        assert round_complete[0]["scores"] == round_complete[1]["scores"]
        assert round_complete[0]["results"] == round_complete[1]["results"]


def test_server_starts_guessing_after_round_timer(
    test_client: TestClient,
    immediate_guessing_transition: None,
    dealt_cards: dict[str, list[str]],
) -> None:
    """Timer expiry transitions the room into guessing automatically."""
    _ = immediate_guessing_transition, dealt_cards
    with joined_players(
        test_client,
        "CODE00",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)],
    ) as (ws1, ws2):
        send_json(ws1, {"type": START_GAME, "difficulty": MEDIUM, "rounds": 1, "drawingTimeLimit": 15})
        assert [receive_json(ws1)["type"], receive_json(ws2)["type"]] == [START_GAME, START_GAME]

        assert [receive_json(ws1)["type"], receive_json(ws2)["type"]] == [START_ROUND, START_ROUND]
        assert [receive_json(ws1)["type"], receive_json(ws2)["type"]] == [START_GUESSING, START_GUESSING]


def test_waiting_room_drawpad_controls_are_shared(test_client: TestClient) -> None:
    """Drawpad events fan out to every connected player."""
    with joined_players(
        test_client,
        "DRAW01",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)],
    ) as (ws1, ws2):
        send_json(
            ws1,
            {
                "type": "draw_stroke_partial",
                # A forged sender id: the relay must carry the real one.
                "playerId": PLAYER_2,
                "stroke": {"color": "#FF0000", "width": 3, "points": [50, 50, 100, 100]},
                "strokeStart": True,
            },
        )
        relays = [receive_json(ws1), receive_json(ws2)]
        assert [r["type"] for r in relays] == ["draw_stroke_batch", "draw_stroke_batch"]
        fragments = [cast("list[dict[str, object]]", r["fragments"]) for r in relays]
        assert [[f["playerId"] for f in batch] for batch in fragments] == [[PLAYER_1], [PLAYER_1]]

        send_json(ws1, {"type": "drawpad_clear", "playerId": PLAYER_1})
        assert [receive_json(ws1)["type"], receive_json(ws2)["type"]] == ["drawpad_clear", "drawpad_clear"]


def test_clients_cannot_deal_a_round(test_client: TestClient) -> None:
    """Rounds are dealt by the server only: a client start_round, even from the host, is rejected."""
    with joined_players(
        test_client,
        "AUTH01",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)],
    ) as (ws1, ws2):
        _ = ws2
        send_json(ws1, {"type": START_ROUND, "round": 1, "cards": {PLAYER_1: {"category": "X", "items": ["a"]}}})

        assert receive_json(ws1)["type"] == PROTOCOL_ERROR

        send_json(ws1, {"type": "request_game_state", "playerId": PLAYER_1})
        room_state = receive_json(ws1)
        assert room_state["type"] == ROOM_STATE
        assert room_state["gamePhase"] == GamePhase.LOBBY.value


def test_room_state_carries_the_server_clock(test_client: TestClient) -> None:
    """Clients correct round timers by the offset between this value and their own clock."""
    with joined_players(test_client, "CLOCK1", [JoinedPlayer(PLAYER_1, ALICE)]) as (ws1,):
        before = int(time.time() * 1000)
        send_json(ws1, {"type": "request_game_state", "playerId": PLAYER_1})
        room_state = receive_json(ws1)

        assert room_state["type"] == ROOM_STATE
        server_time = cast("int", room_state["serverTime"])
        assert before <= server_time <= int(time.time() * 1000)


def _set_privacy(host_ws: WebSocketTestSession, *others: WebSocketTestSession, is_private: bool) -> None:
    """Change the room's privacy and check that every socket hears it before anything else."""
    send_json(host_ws, {"type": "privacy_changed", "isPrivate": is_private})
    # Each socket asks for the state: the change must arrive first, not the state reply.
    for ws in (host_ws, *others):
        send_json(ws, {"type": "request_game_state"})
        assert receive_json(ws) == {"type": "privacy_changed", "isPrivate": is_private}
        assert receive_json(ws)["type"] == ROOM_STATE


def test_privacy_change_reaches_players_and_spectators(test_client: TestClient) -> None:
    """Every socket learns the new privacy, so each page shows or hides vote kicks to match."""
    with (
        joined_players(test_client, "PRIV01", [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)]) as (
            ws1,
            ws2,
        ),
        test_client.websocket_connect("/ws/PRIV01") as watcher,
    ):
        send_json(watcher, {"type": "watch"})
        receive_json(watcher)

        _set_privacy(ws1, ws2, watcher, is_private=False)
        _set_privacy(ws1, ws2, watcher, is_private=True)


def test_public_room_player_can_vote_kick_non_host_player(test_client: TestClient) -> None:
    """Non-host players can vote-kick other non-hosts in public rooms."""
    with joined_players(
        test_client,
        "VKICK1",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB), JoinedPlayer(PLAYER_3, CHARLIE)],
    ) as (ws1, ws2, ws3):
        _set_privacy(ws1, ws2, ws3, is_private=False)
        send_json(ws2, {"type": "initiate_kick", "playerId": PLAYER_2, "targetPlayerId": PLAYER_3})

        for ws in (ws1, ws2, ws3):
            started = receive_json(ws)
            assert started["type"] == KICK_VOTE_STARTED
            assert started["targetPlayerId"] == PLAYER_3

        send_json(ws1, {"type": "cast_kick_vote", "playerId": PLAYER_1, "targetPlayerId": PLAYER_3})

        ws1_messages = [receive_json(ws1), receive_json(ws1)]
        assert [message["type"] for message in ws1_messages] == [KICK_VOTE_UPDATED, PLAYER_KICKED]
        assert ws1_messages[1]["playerId"] == PLAYER_3

        ws2_messages = [receive_json(ws2), receive_json(ws2)]
        assert [message["type"] for message in ws2_messages] == [KICK_VOTE_UPDATED, PLAYER_KICKED]


def test_public_room_players_cannot_vote_kick_the_host(test_client: TestClient) -> None:
    """Host removal is not part of the public-room vote flow."""
    with joined_players(
        test_client,
        "CODE15",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)],
    ) as (ws1, ws2):
        _set_privacy(ws1, ws2, is_private=False)
        send_json(ws2, {"type": "initiate_kick", "playerId": PLAYER_2, "targetPlayerId": PLAYER_1})

        assert receive_json(ws2) == {
            "type": KICK_ERROR,
            "error": HOST_CANNOT_BE_VOTE_KICKED_ERROR,
            "message": "",
        }


def test_private_room_players_cannot_start_vote_kick(test_client: TestClient) -> None:
    """Vote-kick is rejected in a private room, which a new room is."""
    with joined_players(
        test_client,
        "CODE18",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB), JoinedPlayer(PLAYER_3, CHARLIE)],
    ) as (_ws1, ws2, _ws3):
        send_json(ws2, {"type": "initiate_kick", "playerId": PLAYER_2, "targetPlayerId": PLAYER_3})

        assert receive_json(ws2) == {
            "type": KICK_ERROR,
            "error": VOTE_KICK_PUBLIC_ONLY_ERROR,
            "message": "",
        }


def test_reconnecting_player_can_rejoin_same_room(test_client: TestClient) -> None:
    """A reconnecting player can rejoin the same room."""
    room_id = "CODE26"

    with test_client.websocket_connect(f"/ws/{room_id}") as websocket:
        join_player(websocket, "p1", "Alice")

    with test_client.websocket_connect(f"/ws/{room_id}") as websocket:
        assert join_player(websocket, PLAYER_1, ALICE)["type"] == PLAYER_JOINED


def test_guest_seat_needs_its_rejoin_key(test_client: TestClient) -> None:
    """A guest's player_id is public, so taking over the seat needs the key its first join used."""
    room_id = "CODE27"

    with test_client.websocket_connect(f"/ws/{room_id}") as owner:
        assert join_player(owner, PLAYER_1, ALICE, rejoin_key="owner-key")["type"] == PLAYER_JOINED

        for key in ("someone-else", None):
            with test_client.websocket_connect(f"/ws/{room_id}") as intruder:
                reply = join_player(intruder, PLAYER_1, "Mallory", rejoin_key=key)
                assert reply["type"] == JOIN_ERROR
                assert reply["error"] == IDENTITY_CONFLICT

    with test_client.websocket_connect(f"/ws/{room_id}") as owner_again:
        assert join_player(owner_again, PLAYER_1, ALICE, rejoin_key="owner-key")["type"] == PLAYER_JOINED


def test_lobby_refresh_keeps_the_seat_bound_to_its_key(test_client: TestClient) -> None:
    """A lobby refresh removes the player, but nobody else can claim their id until they leave on purpose."""
    room_id = "CODE28"

    with test_client.websocket_connect(f"/ws/{room_id}") as host:
        join_player(host, PLAYER_1, ALICE, rejoin_key="host-key")

        with test_client.websocket_connect(f"/ws/{room_id}") as guest:
            join_player(guest, PLAYER_2, BOB, rejoin_key="guest-key")
        # The guest's socket is gone (a refresh); in the lobby that removes the player.

        with test_client.websocket_connect(f"/ws/{room_id}") as intruder:
            reply = join_player(intruder, PLAYER_2, "Mallory", rejoin_key="other-key")
            assert reply["type"] == JOIN_ERROR
            assert reply["error"] == IDENTITY_CONFLICT

        with test_client.websocket_connect(f"/ws/{room_id}") as guest_again:
            assert join_player(guest_again, PLAYER_2, BOB, rejoin_key="guest-key")["type"] == PLAYER_JOINED
            send_json(guest_again, {"type": "leave", "playerId": PLAYER_2})

        with test_client.websocket_connect(f"/ws/{room_id}") as newcomer:
            reply = join_player(newcomer, PLAYER_2, "Newcomer", rejoin_key="new-key")
            assert reply["type"] == PLAYER_JOINED


def test_drop_flood_cannot_free_a_refreshing_guest_seat(test_client: TestClient) -> None:
    """Throwaway ids that join and drop cannot push out the binding of a guest who just refreshed."""
    room_id = "FLOOD1"

    with test_client.websocket_connect(f"/ws/{room_id}") as host:
        join_player(host, PLAYER_1, ALICE, rejoin_key="host-key")

        with test_client.websocket_connect(f"/ws/{room_id}") as guest:
            join_player(guest, PLAYER_2, BOB, rejoin_key="guest-key")

        for i in range(MAX_ABSENT_BINDINGS):
            with test_client.websocket_connect(f"/ws/{room_id}") as throwaway:
                reply = join_player(throwaway, f"throwaway{i}", "x", rejoin_key=f"key{i}")
        # The guest's binding plus 39 throwaways reach the cap, so the last newcomer waits.
        assert reply["type"] == JOIN_ERROR
        assert reply["error"] == SEATS_BUSY

        with test_client.websocket_connect(f"/ws/{room_id}") as intruder:
            reply = join_player(intruder, PLAYER_2, "Mallory", rejoin_key="other-key")
            assert reply["type"] == JOIN_ERROR
            assert reply["error"] == IDENTITY_CONFLICT

        with test_client.websocket_connect(f"/ws/{room_id}") as guest_again:
            assert join_player(guest_again, PLAYER_2, BOB, rejoin_key="guest-key")["type"] == PLAYER_JOINED


def test_multiple_rooms_can_progress_independently(test_client: TestClient) -> None:
    """Separate rooms can progress independently."""
    with ExitStack() as stack:
        room_sockets: list[tuple[WebSocketTestSession, WebSocketTestSession]] = []

        for index in range(3):
            room_id = f"MULTI{index + 1}"
            joined = cast(
                "tuple[WebSocketTestSession, WebSocketTestSession]",
                stack.enter_context(
                    joined_players(
                        test_client,
                        room_id,
                        [
                            JoinedPlayer(f"p{index}-1", f"Player {index}-1"),
                            JoinedPlayer(f"p{index}-2", f"Player {index}-2"),
                        ],
                    )
                ),
            )
            room_sockets.append(joined)

        for ws1, ws2 in room_sockets:
            send_json(ws1, {"type": START_GAME, "difficulty": MEDIUM, "rounds": 3, "drawingTimeLimit": 60})
            assert [receive_json(ws1)["type"], receive_json(ws2)["type"]] == [START_GAME, START_GAME]


def test_three_player_full_round(test_client: TestClient, dealt_cards: dict[str, list[str]]) -> None:
    """Three players complete a full drawing and guessing round together."""
    drawn_items: dict[str, list[str]] = {
        PLAYER_1: ["cat", "dog"],
        PLAYER_2: ["pizza", "burger"],
        PLAYER_3: ["tennis", "soccer"],
    }
    dealt_cards.update(drawn_items)

    with joined_players(
        test_client,
        "CODE07",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB), JoinedPlayer(PLAYER_3, CHARLIE)],
    ) as (ws1, ws2, ws3):
        sockets = {PLAYER_1: ws1, PLAYER_2: ws2, PLAYER_3: ws3}

        send_json(ws1, {"type": START_GAME, "difficulty": MEDIUM, "rounds": 1, "drawingTimeLimit": 15})
        for ws in (ws1, ws2, ws3):
            assert receive_json(ws)["type"] == START_GAME

        for ws in (ws1, ws2, ws3):
            assert receive_json(ws)["type"] == START_ROUND

        for pid, ws in sockets.items():
            send_json(ws, {"type": "player_ready", "playerId": pid})

        guess_targets: dict[str, str] = {}
        for ws in (ws1, ws2, ws3):
            msgs = [receive_json(ws) for _ in range(4)]
            types = [m["type"] for m in msgs]
            assert types.count(READY_STATUS) == 3
            assert types.count(START_GUESSING) == 1
            if not guess_targets:
                start_guessing_msg = next(m for m in msgs if m["type"] == START_GUESSING)
                guess_targets = cast("dict[str, str]", start_guessing_msg["guessTargets"])

        assert len(guess_targets) == 3

        for guesser_id, target_id in guess_targets.items():
            send_json(
                sockets[guesser_id],
                {
                    "type": "submit_guess",
                    "playerId": guesser_id,
                    "targetPlayerId": target_id,
                    "guesses": drawn_items[target_id],
                },
            )

        for ws in (ws1, ws2, ws3):
            msg = receive_json(ws)
            assert msg["type"] == ROUND_COMPLETE
            assert len(cast("dict[str, object]", msg["scores"])) == 3


@pytest.mark.usefixtures("dealt_cards")
def test_join_blocked_during_active_drawing_round(test_client: TestClient) -> None:
    """Joining while a drawing round is active is rejected."""
    room_id = "CODE30"

    with joined_players(
        test_client,
        room_id,
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)],
    ) as (ws1, ws2):
        send_json(ws1, {"type": START_GAME, "difficulty": MEDIUM, "rounds": 1, "drawingTimeLimit": 60})
        assert receive_json(ws1)["type"] == START_GAME
        assert receive_json(ws2)["type"] == START_GAME

        assert receive_json(ws1)["type"] == START_ROUND
        assert receive_json(ws2)["type"] == START_ROUND

    with test_client.websocket_connect(f"/ws/{room_id}") as ws_late:
        send_json(ws_late, {"type": "request_game_state"})
        snapshot = receive_json(ws_late)
        assert snapshot["type"] == ROOM_STATE
        assert snapshot["gamePhase"] == GamePhase.DRAWING.value

        join_response = join_player(ws_late, "p3", "Charlie")
        assert join_response["type"] == JOIN_ERROR
        assert join_response["error"] == GAME_IN_PROGRESS


@pytest.mark.usefixtures("dealt_cards")
def test_existing_participant_can_rejoin_active_round(test_client: TestClient) -> None:
    """A round participant who refreshes mid-drawing can reconnect, unlike a new player.

    The host (PLAYER_1) stays connected throughout, mirroring a real refresh where
    only one client drops.
    """
    room_id = "CODE32"

    with test_client.websocket_connect(f"/ws/{room_id}") as ws_host:
        assert join_player(ws_host, PLAYER_1, ALICE)["type"] == PLAYER_JOINED

        with test_client.websocket_connect(f"/ws/{room_id}") as ws_guest:
            join_player(ws_guest, PLAYER_2, BOB)

            send_json(ws_host, {"type": START_GAME, "difficulty": MEDIUM, "rounds": 1, "drawingTimeLimit": 60})
            while receive_json(ws_guest)["type"] != START_ROUND:
                pass  # leave only once the server has dealt the round
        # ws_guest is now disconnected (the refresh); the host remains connected.

        with test_client.websocket_connect(f"/ws/{room_id}") as ws_rejoin:
            rejoin_response = join_player(ws_rejoin, PLAYER_2, BOB)
            assert rejoin_response["type"] == PLAYER_JOINED
            assert rejoin_response["playerId"] == PLAYER_2

            # The post-rejoin snapshot must carry this player's own card so the
            # drawing prompt is restored from the server, not from client storage.
            send_json(ws_rejoin, {"type": "request_game_state", "playerId": PLAYER_2})
            snapshot = receive_json(ws_rejoin)
            assert snapshot["type"] == ROOM_STATE
            assert snapshot["gamePhase"] == GamePhase.DRAWING.value
            card = cast("dict[str, object]", snapshot["card"])
            assert card["items"] == ["pizza", "burger"]
            assert snapshot["totalPlayers"] == 2


def test_reconnecting_host_keeps_role(test_client: TestClient) -> None:
    """A host who refreshes (disconnect + rejoin) reclaims the host role.

    The guest stays connected throughout, so the host-transfer grace window is
    what protects the role until the host's rejoin cancels the pending transfer.
    """
    room_id = "CODE11"

    with test_client.websocket_connect(f"/ws/{room_id}") as ws_guest:
        with test_client.websocket_connect(f"/ws/{room_id}") as ws_host:
            assert join_player(ws_host, PLAYER_1, ALICE)["type"] == PLAYER_JOINED  # first joiner => host
            join_player(ws_guest, PLAYER_2, BOB)
        # ws_host is now disconnected (the host's refresh); the guest stays.

        with test_client.websocket_connect(f"/ws/{room_id}") as ws_host_again:
            join_player(ws_host_again, PLAYER_1, ALICE)
            # The snapshot must still name PLAYER_1 as host (the pending transfer
            # was cancelled when the host reconnected).
            send_json(ws_host_again, {"type": "request_game_state", "playerId": PLAYER_1})
            snapshot = next(msg for msg in (receive_json(ws_host_again) for _ in range(5)) if msg["type"] == ROOM_STATE)
            assert snapshot["hostId"] == PLAYER_1


@pytest.mark.usefixtures("dealt_cards")
def test_round_complete_includes_highlights(test_client: TestClient) -> None:
    """The round-complete payload carries computed highlights, broadcast identically."""
    with joined_players(
        test_client,
        "CODE09",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)],
    ) as (ws1, ws2):
        send_json(ws1, {"type": START_GAME, "difficulty": MEDIUM, "rounds": 1, "drawingTimeLimit": 15})
        receive_json(ws1)
        receive_json(ws2)

        receive_json(ws1)
        receive_json(ws2)

        send_json(ws1, {"type": "player_ready", "playerId": PLAYER_1})
        receive_json(ws1)
        receive_json(ws2)
        send_json(ws2, {"type": "player_ready", "playerId": PLAYER_2})
        # The second ready triggers two broadcasts per client: the ready_status
        # update and the start_guessing transition.
        for _ in range(2):
            receive_json(ws1)
        for _ in range(2):
            receive_json(ws2)

        send_json(ws1, {"type": "submit_guess", "playerId": PLAYER_1, "targetPlayerId": PLAYER_2, "guesses": ["x"]})
        send_json(ws2, {"type": "submit_guess", "playerId": PLAYER_2, "targetPlayerId": PLAYER_1, "guesses": ["y"]})

        round_complete = (receive_json(ws1), receive_json(ws2))
        assert round_complete[0]["type"] == ROUND_COMPLETE
        assert round_complete[0]["highlights"] == round_complete[1]["highlights"]

        highlights = cast("dict[str, dict[str, object]]", round_complete[0]["highlights"])
        assert highlights is not None
        # Both players submitted non-empty guesses, so a speed demon is always present.
        assert highlights["speedDemon"]["playerId"] == PLAYER_1


def test_oversized_payload_rejected_without_closing(
    test_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An oversized inbound frame is rejected with an error; the socket stays open."""
    protocol_error = "protocol_error"
    payload_too_large = "payload_too_large"
    monkeypatch.setattr(settings, "ws_max_message_bytes", 10)
    with joined_players(test_client, "CODE01", [JoinedPlayer(PLAYER_1, ALICE)]) as (ws1,):
        ws1.send_text("x" * 50)
        first = receive_json(ws1)
        assert first["type"] == protocol_error
        assert first["error"] == payload_too_large

        # Connection is still alive: a second oversized frame is rejected the same way.
        ws1.send_text("y" * 50)
        second = receive_json(ws1)
        assert second["error"] == payload_too_large


def test_reaction_send_broadcasts_to_all_players(test_client: TestClient) -> None:
    """A reaction on the results wall is echoed to every player in the room, including the sender."""
    reaction_key = "laugh"
    reaction_received = "reaction_received"
    with joined_players(
        test_client,
        "CODE24",
        [JoinedPlayer(PLAYER_1, ALICE), JoinedPlayer(PLAYER_2, BOB)],
    ) as (ws1, ws2):
        room = room_manager.get_room("CODE24")
        assert room is not None
        room.round_drawings[PLAYER_2] = DRAWING_DATA_URL
        room.metadata.game_phase = GamePhase.ROUND_RESULTS
        send_json(ws1, {"type": "reaction_send", "drawingId": PLAYER_2, "reactionKey": reaction_key})

        for socket in (ws1, ws2):
            message = receive_json(socket)
            assert message["type"] == reaction_received
            assert message["drawingId"] == PLAYER_2
            assert message["reactionKey"] == reaction_key
            assert message["senderId"] == PLAYER_1


@pytest.mark.parametrize(
    "opening",
    [
        pytest.param(
            [
                {"type": "join", "playerId": PLAYER_1, "name": ALICE, "rejoinKey": "key-p1"},
                {"type": "request_game_state", "playerId": PLAYER_1},
            ],
            id="player",
        ),
        pytest.param([{"type": "watch"}], id="spectator"),
    ],
)
def test_a_new_connection_receives_one_room_state(test_client: TestClient, opening: list[dict[str, object]]) -> None:
    """Each snapshot carries every drawing of the game, so a connection must not get two."""
    with test_client.websocket_connect("/ws/SNAP01") as websocket:
        for message in opening:
            send_json(websocket, message)
        # A malformed frame gets a protocol_error, which marks the end of the replies.
        websocket.send_text("not json")
        types: list[object] = []
        while (message_type := receive_json(websocket)["type"]) != PROTOCOL_ERROR:
            types.append(message_type)

    assert types.count(ROOM_STATE) == 1
