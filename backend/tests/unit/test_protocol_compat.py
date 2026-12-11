"""The protocol check flags server-event changes that break pages loaded from main."""

from __future__ import annotations

import copy
import json
from typing import TYPE_CHECKING, Any

import pytest

from app.rooms.manager import GameRoom
from app.rooms.protocol import PROTOCOL_VERSION
from scripts import check_protocol_compat
from scripts.generate_contracts import PROTOCOL_VERSION_KEY

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

ROOM_STATE = {
    "type": "object",
    "properties": {
        "type": {"const": "room_state"},
        "gamePhase": {"enum": ["lobby", "drawing"], "type": "string"},
        "players": {
            "type": "array",
            "items": {"type": "object", "properties": {"name": {"type": "string", "maxLength": 80}}},
        },
        "serverTime": {"type": "integer", "minimum": 0, "maximum": 10_000},
    },
    "required": ["gamePhase", "players", "type"],
}
OLD = {PROTOCOL_VERSION_KEY: 1, "oneOf": [ROOM_STATE], "discriminator": {"propertyName": "type"}}


def _room_state(schema: dict[str, Any]) -> dict[str, Any]:
    return schema["oneOf"][0]


def _drop(key: str) -> Callable[[dict[str, Any]], None]:
    return lambda s: _room_state(s)["properties"].pop(key)


BREAKING: dict[str, Callable[[dict[str, Any]], None]] = {
    "removed field": _drop("serverTime"),
    "removed nested field": lambda s: _room_state(s)["properties"]["players"]["items"]["properties"].pop("name"),
    "changed type": lambda s: _room_state(s)["properties"]["serverTime"].update(type="string"),
    "added enum value": lambda s: _room_state(s)["properties"]["gamePhase"]["enum"].append("sketching"),
    "enum became free text": lambda s: _room_state(s)["properties"]["gamePhase"].pop("enum"),
    "required field became optional": lambda s: _room_state(s)["required"].remove("players"),
    "removed event type": lambda s: s["oneOf"].clear(),
    "raised maximum": lambda s: _room_state(s)["properties"]["serverTime"].update(maximum=20_000),
    "lowered minimum": lambda s: _room_state(s)["properties"]["serverTime"].update(minimum=-1),
    "dropped maxLength": lambda s: _room_state(s)["properties"]["players"]["items"]["properties"]["name"].pop(
        "maxLength"
    ),
}
COMPATIBLE: dict[str, Callable[[dict[str, Any]], None]] = {
    "added field": lambda s: _room_state(s)["properties"].update(protocolVersion={"type": "integer"}),
    "added event type": lambda s: s["oneOf"].append({"type": "object", "properties": {"type": {"const": "new"}}}),
    "dropped enum value": lambda s: _room_state(s)["properties"]["gamePhase"]["enum"].remove("drawing"),
    "optional field became required": lambda s: _room_state(s)["required"].append("serverTime"),
    "tightened bounds": lambda s: _room_state(s)["properties"]["serverTime"].update(minimum=1, maximum=9_000),
}


def _changed(change: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
    new = copy.deepcopy(OLD)
    change(new)
    return new


@pytest.mark.parametrize("change", BREAKING.values(), ids=BREAKING.keys())
def test_flags_changes_that_break_open_pages(change: Callable[[dict[str, Any]], None]) -> None:
    """Each of these makes a page built against OLD drop room_state."""
    assert check_protocol_compat.breaking_changes(OLD, _changed(change))


@pytest.mark.parametrize("change", COMPATIBLE.values(), ids=COMPATIBLE.keys())
def test_passes_changes_open_pages_survive(change: Callable[[dict[str, Any]], None]) -> None:
    """An open page strips an added field and never meets a dropped value, so no bump is needed."""
    assert check_protocol_compat.breaking_changes(OLD, _changed(change)) == []


@pytest.mark.parametrize(("new_version", "exit_code"), [(1, 1), (2, 0)])
def test_main_needs_a_version_bump_for_a_breaking_change(
    new_version: int, exit_code: int, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The same version fails the check; a bumped one passes, since open pages then offer a reload."""
    new = _changed(_drop("serverTime")) | {PROTOCOL_VERSION_KEY: new_version}
    (tmp_path / check_protocol_compat.SCHEMA_PATH).parent.mkdir(parents=True)
    (tmp_path / check_protocol_compat.SCHEMA_PATH).write_text(json.dumps(new))
    monkeypatch.setattr(check_protocol_compat, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(
        check_protocol_compat, "_git", lambda *args: {"merge-base": "abc1234\n", "show": json.dumps(OLD)}[args[0]]
    )

    assert check_protocol_compat.main() == exit_code


def test_room_state_carries_the_protocol_version() -> None:
    """An open page compares this with the version it was built with."""
    room = GameRoom("ROOM01")

    assert room.room_state_event().model_dump(by_alias=True)["protocolVersion"] == PROTOCOL_VERSION
