"""A room saved by an earlier release, with guest-account bindings, still loads and plays."""

import json
from typing import TYPE_CHECKING

import pytest

from app.core.types import GamePhase
from app.rooms import player_lifecycle, rounds
from app.rooms.manager import GameRoom
from app.rooms.player_lifecycle import JoinRefusedError
from app.rooms.state import RoomState
from tests.constants import IDENTITY_CONFLICT
from tests.support import as_websocket

if TYPE_CHECKING:
    from collections.abc import Callable

    from tests.support import TestWebSocket

HOST = "p1"
GUEST = "p2"

# Saved with RoomState.model_dump_json() by a release that still had guest accounts
# (`player_user_ids`). Rooms outlive deploys and rollbacks, so this JSON must keep loading.
SAVED_ROOM = """
{
  "room_id": "FIXTURE",
  "host_id": "p1",
  "last_host_id": "p1",
  "created_at": 1700000000.0,
  "emptied_at": null,
  "is_hibernated": false,
  "metadata": {
    "game_phase": "guessing",
    "round_start_time": 1700000000000,
    "guessing_start_time": 1700000030000,
    "drawing_time_limit": 30,
    "guessing_time_limit": 45,
    "difficulty": "hard",
    "max_rounds": 3,
    "current_round": 2,
    "pad_visibility": false,
    "ready_players": [
      "p2"
    ],
    "is_private": true,
    "default_locale": "nl",
    "player_locales": {
      "p1": "en",
      "p2": "nl"
    },
    "player_user_ids": {
      "p1": "user-1"
    },
    "player_rejoin_keys": {
      "p1": "7ad27eea60ceba5f24ce706ab14202721fe5c1d3a9082ebdede0b639e535a1bc",
      "p2": "1c2f6c25015958693661611c5ea0dc992a9ae37ff8bc1ef2d5ee5a78a28ccc4c"
    },
    "custom_category_ids": [
      3,
      7
    ],
    "player_assignments": {
      "p1": {
        "category_id": 7,
        "category": "Pets",
        "item_ids": [
          1,
          2
        ],
        "items": [
          "cat",
          "dog"
        ],
        "alternatives": {
          "cat": [
            "kitten"
          ]
        }
      },
      "p2": {
        "category_id": 7,
        "category": "Animals",
        "item_ids": [
          1,
          2
        ],
        "items": [
          "cat",
          "dog"
        ],
        "alternatives": {
          "cat": [
            "kitten"
          ]
        }
      }
    },
    "guess_targets": {
      "p1": "p2",
      "p2": "p1"
    },
    "guess_submissions": [
      {
        "player_id": "p1",
        "target_player_id": "p2",
        "guesses": [
          "cat"
        ],
        "submitted_at": 1700000040000
      }
    ],
    "submitted_players": [
      "p1"
    ],
    "player_scores": {
      "p1": 20,
      "p2": 10,
      "p3": 5
    },
    "player_seats": {
      "p1": 0,
      "p2": 1
    }
  }
}
"""


def test_saved_room_round_trips_without_retired_fields() -> None:
    """Saving again drops only retired fields, all optional in the release before, so it can still read it."""
    state = RoomState.model_validate_json(SAVED_ROOM)
    expected = json.loads(SAVED_ROOM)
    del expected["metadata"]["player_user_ids"]
    del expected["metadata"]["custom_category_ids"]
    assert json.loads(state.model_dump_json()) == expected


async def test_restored_host_reclaims_with_its_rejoin_key(make_ws: Callable[..., TestWebSocket]) -> None:
    """After a restart the saved host gets the role back by its rejoin key; its player_id alone is not enough."""
    room = GameRoom.from_state(RoomState.model_validate_json(SAVED_ROOM))
    with pytest.raises(JoinRefusedError) as refused:
        await player_lifecycle.add_player(room, HOST, "Mallory", as_websocket(make_ws()), rejoin_key="stolen-id")
    assert refused.value.code == IDENTITY_CONFLICT

    _player, restored_host = await player_lifecycle.add_player(
        room, HOST, "Al", as_websocket(make_ws()), rejoin_key="key-p1"
    )
    assert restored_host
    assert room.host_id == HOST
    assert room.last_host_id == HOST


async def test_saved_room_restores_and_plays(make_ws: Callable[..., TestWebSocket]) -> None:
    """A restored room keeps seats, identity and settings, and can start a fresh game."""
    room = GameRoom.from_state(RoomState.model_validate_json(SAVED_ROOM))
    assert room.room_state_event(for_player_id=HOST).card is None
    assert room.metadata.game_phase == GamePhase.LOBBY
    assert room.metadata.player_scores == {}

    await player_lifecycle.add_player(room, HOST, "Al", as_websocket(make_ws()), rejoin_key="key-p1")
    with pytest.raises(JoinRefusedError) as refused:
        await player_lifecycle.add_player(room, GUEST, "Bo", as_websocket(make_ws()), rejoin_key="wrong")
    assert refused.value.code == IDENTITY_CONFLICT
    await player_lifecycle.add_player(room, GUEST, "Bo", as_websocket(make_ws()), rejoin_key="key-p2")
    assert room.host_id == HOST
    assert room.metadata.player_seats == {HOST: 0, GUEST: 1}

    await player_lifecycle.remove_player(room, GUEST, forget_identity=True)
    assert GUEST not in room.metadata.player_assignments
    assert GUEST not in room.metadata.player_rejoin_keys
    assert GUEST not in room.metadata.player_scores

    rounds.reset_game(room)
    assert room.metadata.game_phase == GamePhase.LOBBY
    assert room.metadata.player_scores == {HOST: 0}
    assert room.metadata.is_private


async def test_restored_host_without_rejoin_key_is_not_reclaimable(make_ws: Callable[..., TestWebSocket]) -> None:
    """A saved host bound only by its account has nothing left to prove it: its public player_id gets no host role."""
    saved = json.loads(SAVED_ROOM)
    del saved["metadata"]["player_rejoin_keys"][HOST]
    room = GameRoom.from_state(RoomState.model_validate(saved))
    await player_lifecycle.add_player(room, GUEST, "Bo", as_websocket(make_ws()), rejoin_key="key-p2")

    _player, restored_host = await player_lifecycle.add_player(
        room, HOST, "Mallory", as_websocket(make_ws()), rejoin_key="mallory"
    )
    assert not restored_host
    assert room.host_id != HOST
