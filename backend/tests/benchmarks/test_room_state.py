"""Benchmarks of the room snapshots: the Redis save and restore, and the websocket room_state."""
# spell-checker: ignore elefant, tigger

from __future__ import annotations

from typing import TYPE_CHECKING

from app.rooms.manager import MAX_LOBBY_STROKES, GameRoom
from app.rooms.protocol import DrawStrokePayload, GalleryDrawingPayload, RevealText, encode_ws_message
from app.rooms.state import GuessSubmissionState, PlayerPromptAssignmentState, RoomMetadataState, RoomState

if TYPE_CHECKING:
    from pytest_codspeed import BenchmarkFixture

PLAYER_IDS = [f"player-{i}" for i in range(8)]


def _mid_round_room() -> RoomState:
    """A full room in the guessing phase, with every card dealt and every guess in."""
    metadata = RoomMetadataState(
        game_phase="guessing",
        current_round=3,
        player_locales=dict.fromkeys(PLAYER_IDS, "en"),
        player_rejoin_keys=dict.fromkeys(PLAYER_IDS, "a" * 64),
        player_seats={player_id: i for i, player_id in enumerate(PLAYER_IDS)},
        player_scores={player_id: i * 2 for i, player_id in enumerate(PLAYER_IDS)},
        ready_players=set(PLAYER_IDS),
        player_assignments={
            player_id: PlayerPromptAssignmentState(
                category_id=7,
                category="Animals",
                item_ids=list(range(6)),
                items=["elephant", "giraffe", "tiger", "zebra", "lion", "monkey"],
                alternatives={"elephant": ["elefant"], "tiger": ["big cat"]},
            )
            for player_id in PLAYER_IDS
        },
        guess_targets={player_id: PLAYER_IDS[(i + 1) % len(PLAYER_IDS)] for i, player_id in enumerate(PLAYER_IDS)},
        guess_submissions=[
            GuessSubmissionState(
                player_id=player_id,
                target_player_id=PLAYER_IDS[(i + 1) % len(PLAYER_IDS)],
                guesses=["elephant", "giraffe", "tigger", "horse"],
                submitted_at=1_700_000_000_000 + i,
            )
            for i, player_id in enumerate(PLAYER_IDS)
        ],
        submitted_players=set(PLAYER_IDS),
    )
    return RoomState(room_id="ABCD", host_id=PLAYER_IDS[0], created_at=1_700_000_000.0, metadata=metadata)


def test_dump_room_state(benchmark: BenchmarkFixture) -> None:
    """Serialize a mid-round room for Redis."""
    room = _mid_round_room()

    payload = benchmark(room.model_dump_json)

    assert RoomState.model_validate_json(payload) == room


def test_load_room_state(benchmark: BenchmarkFixture) -> None:
    """Restore a mid-round room from Redis."""
    room = _mid_round_room()

    restored = benchmark(RoomState.model_validate_json, room.model_dump_json())

    assert restored == room


def test_room_state_event_max_gallery(benchmark: BenchmarkFixture) -> None:
    """Build and encode the room_state of a finished 10-player, 10-round game, the largest one a room sends."""
    room = GameRoom("ABCD")
    drawing = "data:image/webp;base64," + "A" * 56 * 1024
    # The longest reveal a drawing can carry: six prompts and ten guesses of 100 characters.
    items = [RevealText(text="elephant") for _ in range(6)]
    guesses = [RevealText(text="g" * 100) for _ in range(10)]
    room.drawing_history = [
        GalleryDrawingPayload(
            round=r,
            playerId=f"player-{p}",
            name=f"Player {p}",
            color="#d55e00",
            drawing=drawing,
            category="Animals",
            items=items,
            guesserId="player-0",
            guesses=guesses,
        )
        for r in range(10)
        for p in range(10)
    ]
    room.round_drawings = {f"player-{p}": drawing for p in range(10)}
    room.lobby_strokes = [
        DrawStrokePayload(color="#0072b2", width=4.5, points=list(range(80))) for _ in range(MAX_LOBBY_STROKES)
    ]

    text = benchmark(lambda: encode_ws_message(room.room_state_event()))

    assert len(text) > 110 * len(drawing)
