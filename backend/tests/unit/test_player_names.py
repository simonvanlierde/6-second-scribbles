"""Player names: cleaned at the protocol boundary, suffixed when a room already has them."""
# cspell: disable -- names in other scripts and escaped invisible characters

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from app.rooms import player_lifecycle
from app.rooms.manager import GameRoom
from app.rooms.protocol import PLAYER_NAME_MAX_LENGTH, JoinEvent, parse_client_event
from tests.support import TestWebSocket, as_websocket


def _parse_name(name: str) -> str:
    event = parse_client_event(json.dumps({"type": "join", "playerId": "p", "name": name, "rejoinKey": "k"}))
    assert isinstance(event, JoinEvent)
    return event.name


# (raw name, name the server keeps; None when the join is refused)
NAME_CASES = [
    pytest.param("", None, id="empty"),
    pytest.param("   ", None, id="spaces"),
    pytest.param("\u3000\t\n", None, id="other-whitespace"),
    pytest.param("\u200b\u200c\u200d\ufeff", None, id="zero-width-only"),
    pytest.param("\u3164\u3164", None, id="hangul-filler-only"),
    pytest.param("\u0301" * 3, None, id="marks-only"),
    pytest.param("\u202eecilA", "ecilA", id="bidi-override"),
    pytest.param("\u2067Sam\u2069", "Sam", id="bidi-isolate"),
    pytest.param("S\u200ba\u200dm", "Sam", id="zero-width-inside"),
    pytest.param("a" + "\u0301" * 79, "\u00e1" + "\u0301" * 4, id="combining-flood"),
    pytest.param("  Sam   Lee  ", "Sam Lee", id="whitespace-folded"),
    pytest.param("x\nINFO fake", "x INFO fake", id="newline"),
    pytest.param("A" * 30, "A" * PLAYER_NAME_MAX_LENGTH, id="too-long-trimmed"),
    pytest.param("e\u0301mile", "\u00e9mile", id="nfc"),
    pytest.param("สมชาย ใจดี", "สมชาย ใจดี", id="thai"),
    pytest.param("กิ่ง", "กิ่ง", id="thai-stacked-marks"),
    pytest.param("देवनागरी", "देवनागरी", id="devanagari"),
    pytest.param("क्षत्रिय", "क्षत्रिय", id="devanagari-conjunct"),
    pytest.param("さくら たろう", "さくら たろう", id="japanese"),
    pytest.param("王小明", "王小明", id="chinese"),
    pytest.param("김민준", "김민준", id="korean"),
    pytest.param("\u1100\u1161\u11a8", "\uac01", id="korean-jamo"),
]


@pytest.mark.parametrize(("raw", "expected"), NAME_CASES)
def test_join_name_is_cleaned_or_refused(raw: str, expected: str | None) -> None:
    """Blank and spoofing names are refused or cleaned; names in other scripts keep their marks."""
    if expected is None:
        with pytest.raises(ValidationError):
            _parse_name(raw)
    else:
        assert _parse_name(raw) == expected


async def _join(room: GameRoom, player_id: str, name: str) -> str:
    player, _ = await player_lifecycle.add_player(room, player_id, name, as_websocket(TestWebSocket()))
    return player.name


async def test_duplicate_names_get_a_number() -> None:
    """A second and third "Sam" become "Sam 2" and "Sam 3"; case does not make a name new."""
    room = GameRoom("NAMES1")
    assert [await _join(room, pid, name) for pid, name in [("p1", "Sam"), ("p2", "sam"), ("p3", "Sam")]] == [
        "Sam",
        "sam 2",
        "Sam 3",
    ]


async def test_suffix_keeps_the_name_within_the_limit() -> None:
    """A full-length duplicate loses its last characters to the suffix, not the length limit."""
    room = GameRoom("NAMES2")
    long_name = "A" * PLAYER_NAME_MAX_LENGTH
    await _join(room, "p1", long_name)
    second = await _join(room, "p2", long_name)
    assert second == "A" * (PLAYER_NAME_MAX_LENGTH - 2) + " 2"
    assert len(second) <= PLAYER_NAME_MAX_LENGTH


async def test_rejoining_seat_keeps_its_name() -> None:
    """A reconnect is not suffixed against itself, and "Sam 2" stays "Sam 2" after "Sam" leaves."""
    room = GameRoom("NAMES3")
    joined = [await _join(room, "p1", "Sam"), await _join(room, "p2", "Sam"), await _join(room, "p1", "Sam")]
    await player_lifecycle.remove_player(room, "p1")
    rejoined = [await _join(room, "p2", "Sam"), await _join(room, "p2", "Kim")]
    assert (joined, rejoined) == (["Sam", "Sam 2", "Sam"], ["Sam 2", "Kim"])
