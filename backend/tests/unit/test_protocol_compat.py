"""The protocol check flags event changes that break pages loaded from main, in both directions."""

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
        "serverTime": {"type": "integer", "minimum": 0, "maximum": 10_000, "multipleOf": 1000},
        "drawerId": {"anyOf": [{"type": "string", "maxLength": 36}, {"type": "null"}]},
        "answer": {"anyOf": [{"type": "string"}, {"type": "integer"}]},
        "hint": {"anyOf": [{"type": "string"}, {"type": "integer"}, {"type": "null"}]},
        "round": {
            "anyOf": [
                {"type": "object", "properties": {"number": {"type": "integer"}, "word": {"type": "string"}}},
                {"type": "null"},
            ]
        },
    },
    "required": ["gamePhase", "players", "type"],
}
OLD = {PROTOCOL_VERSION_KEY: 1, "oneOf": [ROOM_STATE], "discriminator": {"propertyName": "type"}}


def _room_state(schema: dict[str, Any]) -> dict[str, Any]:
    return schema["oneOf"][0]


def _drop(key: str) -> Callable[[dict[str, Any]], None]:
    return lambda s: _room_state(s)["properties"].pop(key)


def _keep_branch(key: str, index: int) -> Callable[[dict[str, Any]], None]:
    """Collapse the union `key` to its branch `index`, as `X | None` -> `X` does."""
    return lambda s: _room_state(s)["properties"].update({key: _room_state(s)["properties"][key]["anyOf"][index]})


BREAKING: dict[str, Callable[[dict[str, Any]], object]] = {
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
    "dropped multipleOf": lambda s: _room_state(s)["properties"]["serverTime"].pop("multipleOf"),
    "became nullable": lambda s: _room_state(s)["properties"].update(
        serverTime={"anyOf": [_room_state(OLD)["properties"]["serverTime"], {"type": "null"}]}
    ),
    "no longer nullable, with a dropped bound": lambda s: (
        _keep_branch("drawerId", 0)(s),
        _room_state(s)["properties"]["drawerId"].pop("maxLength"),
    ),
    "no longer nullable, with a removed field": lambda s: (
        _keep_branch("round", 0)(s),
        _room_state(s)["properties"]["round"]["properties"].pop("word"),
    ),
    "union branch became a new type": lambda s: _room_state(s)["properties"].update(answer={"type": "boolean"}),
    "union gained a branch": lambda s: _room_state(s)["properties"]["answer"]["anyOf"].append({"type": "boolean"}),
}
COMPATIBLE: dict[str, Callable[[dict[str, Any]], None]] = {
    "added field": lambda s: _room_state(s)["properties"].update(protocolVersion={"type": "integer"}),
    "added event type": lambda s: s["oneOf"].append({"type": "object", "properties": {"type": {"const": "new"}}}),
    "dropped enum value": lambda s: _room_state(s)["properties"]["gamePhase"]["enum"].remove("drawing"),
    "optional field became required": lambda s: _room_state(s)["required"].append("serverTime"),
    "tightened bounds": lambda s: _room_state(s)["properties"]["serverTime"].update(minimum=1, maximum=9_000),
    # A page that accepts `X | None` also accepts `X`.
    "no longer nullable": _keep_branch("drawerId", 0),
    "nullable object no longer nullable": _keep_branch("round", 0),
    "dropped a non-null union branch": _keep_branch("answer", 1),
    "dropped the null branch of a wider union": lambda s: _room_state(s)["properties"]["hint"]["anyOf"].pop(),
}


def _changed(change: Callable[[dict[str, Any]], object]) -> dict[str, Any]:
    new = copy.deepcopy(OLD)
    change(new)
    return new


@pytest.mark.parametrize("change", BREAKING.values(), ids=BREAKING.keys())
def test_flags_changes_that_break_open_pages(change: Callable[[dict[str, Any]], object]) -> None:
    """Each of these makes a page built against OLD drop room_state."""
    assert check_protocol_compat.breaking_changes(OLD, _changed(change))


@pytest.mark.parametrize("change", COMPATIBLE.values(), ids=COMPATIBLE.keys())
def test_passes_changes_open_pages_survive(change: Callable[[dict[str, Any]], None]) -> None:
    """An open page strips an added field and never meets a dropped value, so no bump is needed."""
    assert check_protocol_compat.breaking_changes(OLD, _changed(change)) == []


SUBMIT_GUESS = {
    "type": "object",
    "properties": {
        "type": {"const": "submit_guess"},
        "playerId": {"anyOf": [{"type": "string", "pattern": "^[a-z0-9-]+$"}, {"type": "null"}]},
        "guess": {"type": "string", "minLength": 1, "maxLength": 200},
        "difficulty": {"enum": ["easy", "hard"], "type": "string"},
        "score": {"type": "integer"},
    },
    "required": ["guess", "type"],
}
CLIENT_OLD = {"oneOf": [SUBMIT_GUESS], "discriminator": {"propertyName": "type"}}


def _guess(schema: dict[str, Any]) -> dict[str, Any]:
    return schema["oneOf"][0]


def _guess_field(name: str) -> Callable[[dict[str, Any]], dict[str, Any]]:
    return lambda s: _guess(s)["properties"][name]


CLIENT_BREAKING: dict[str, Callable[[dict[str, Any]], object]] = {
    "new required field": lambda s: (
        _guess(s)["properties"].update(round={"type": "integer"}),
        _guess(s)["required"].append("round"),
    ),
    "optional field became required": lambda s: _guess(s)["required"].append("difficulty"),
    "removed event type": lambda s: s["oneOf"].clear(),
    "lowered maximum": lambda s: _guess_field("guess")(s).update(maxLength=100),
    "raised minimum": lambda s: _guess_field("guess")(s).update(minLength=2),
    "added bound": lambda s: _guess_field("difficulty")(s).update(maxLength=4),
    "changed type": lambda s: _guess_field("guess")(s).update(type="integer"),
    "no longer nullable": lambda s: _guess(s)["properties"].update(playerId={"type": "string"}),
    "changed pattern": lambda s: _guess_field("playerId")(s)["anyOf"][0].update(pattern="^[a-z]+$"),
    "dropped enum value": lambda s: _guess_field("difficulty")(s)["enum"].remove("hard"),
    "added format": lambda s: _guess_field("guess")(s).update(format="uuid"),
    "added multipleOf": lambda s: _guess_field("guess")(s).update(multipleOf=2),
    "added uniqueItems": lambda s: _guess_field("guess")(s).update(uniqueItems=True),
    "added maxProperties": lambda s: _guess(s).update(maxProperties=3),
    "became nullable with a tighter bound": lambda s: _guess(s)["properties"].update(
        guess={"anyOf": [{"type": "string", "minLength": 1, "maxLength": 100}, {"type": "null"}]}
    ),
    "removed field of a closed object": lambda s: (
        _guess(s).update(additionalProperties=False),
        _guess(s)["properties"].pop("difficulty"),
    ),
}
CLIENT_COMPATIBLE: dict[str, Callable[[dict[str, Any]], object]] = {
    "new optional field": lambda s: _guess(s)["properties"].update(round={"type": "integer"}),
    "removed optional field": lambda s: _guess(s)["properties"].pop("difficulty"),
    "removed required field": lambda s: (
        _guess(s)["properties"].pop("guess"),
        _guess(s)["required"].remove("guess"),
    ),
    "required field became optional": lambda s: _guess(s)["required"].remove("guess"),
    "loosened bounds": lambda s: _guess_field("guess")(s).update(minLength=0, maxLength=400),
    "dropped bound": lambda s: _guess_field("guess")(s).pop("maxLength"),
    "added enum value": lambda s: _guess_field("difficulty")(s)["enum"].append("medium"),
    "new event type": lambda s: s["oneOf"].append({"type": "object", "properties": {"type": {"const": "new"}}}),
    "became nullable": lambda s: _guess(s)["properties"].update(
        guess={"anyOf": [{"type": "string", "minLength": 1, "maxLength": 200}, {"type": "null"}]}
    ),
    "integer became number": lambda s: _guess(s)["properties"].update(score={"type": "number"}),
}


def _client_changed(change: Callable[[dict[str, Any]], object]) -> dict[str, Any]:
    new = copy.deepcopy(CLIENT_OLD)
    change(new)
    return new


@pytest.mark.parametrize("change", CLIENT_BREAKING.values(), ids=CLIENT_BREAKING.keys())
def test_flags_client_changes_the_server_would_reject(change: Callable[[dict[str, Any]], object]) -> None:
    """Each of these makes the new server reject a message a page built against CLIENT_OLD sends."""
    assert check_protocol_compat.rejected_client_events(CLIENT_OLD, _client_changed(change))


@pytest.mark.parametrize("change", CLIENT_COMPATIBLE.values(), ids=CLIENT_COMPATIBLE.keys())
def test_passes_client_changes_the_server_accepts(change: Callable[[dict[str, Any]], object]) -> None:
    """The server drops unknown fields and never needs a value an old page cannot send."""
    assert check_protocol_compat.rejected_client_events(CLIENT_OLD, _client_changed(change)) == []


@pytest.mark.parametrize(("new_version", "exit_code"), [(1, 1), (2, 0)])
@pytest.mark.parametrize(
    ("server_change", "client_change"),
    [(_drop("serverTime"), lambda _: None), (lambda _: None, CLIENT_BREAKING["new required field"])],
    ids=["server event", "client event"],
)
def test_main_needs_a_version_bump_for_a_breaking_change(
    server_change: Callable[[dict[str, Any]], None],
    client_change: Callable[[dict[str, Any]], object],
    new_version: int,
    exit_code: int,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The same version fails the check; a bumped one passes, since open pages then offer a reload."""
    old = {check_protocol_compat.SERVER_SCHEMA_PATH: OLD, check_protocol_compat.CLIENT_SCHEMA_PATH: CLIENT_OLD}
    new = {
        check_protocol_compat.SERVER_SCHEMA_PATH: _changed(server_change) | {PROTOCOL_VERSION_KEY: new_version},
        check_protocol_compat.CLIENT_SCHEMA_PATH: _client_changed(client_change),
    }
    for path, schema in new.items():
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_text(json.dumps(schema))
    monkeypatch.setattr(check_protocol_compat, "REPO_ROOT", tmp_path)

    def git(*args: str) -> str:
        return {"merge-base": "abc1234\n"}.get(args[0]) or json.dumps(old[args[1].removeprefix("abc1234:")])

    monkeypatch.setattr(check_protocol_compat, "_git", git)

    assert check_protocol_compat.main() == exit_code


def test_room_state_carries_the_protocol_version() -> None:
    """An open page compares this with the version it was built with."""
    room = GameRoom("ROOM01")

    assert room.room_state_event().model_dump(by_alias=True)["protocolVersion"] == PROTOCOL_VERSION
