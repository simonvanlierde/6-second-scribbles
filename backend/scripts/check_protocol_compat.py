"""Fail when an event schema breaks open pages without a PROTOCOL_VERSION bump.

Compares the event schemas in contracts/jsonschema/ with the same files where this branch left
origin/main. Prod deploys from main, so any main commit may have served the page that is open
now. Both directions break such a page (contracts/README.md):

- Server events: the page drops a whole message when a field it requires is gone or no longer
  required, a type or const changed, an enum gained a value, or a bound or pattern was loosened.
- Client events: the server rejects what the page sends when a field became required, an event
  type or union branch is gone, a type or const changed, an enum lost a value, or a bound or
  pattern was tightened. It drops fields it does not know, so a removed field is safe.

Either change needs a new PROTOCOL_VERSION, so those pages offer a reload instead.

Run from the backend directory:
    uv run python -m scripts.check_protocol_compat
"""

# ruff: noqa: T201, S603, S607 # a CLI that prints and runs git with a fixed argv

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Any

from scripts.generate_contracts import PROTOCOL_VERSION_KEY

if TYPE_CHECKING:
    from collections.abc import Callable

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVER_SCHEMA_PATH = "contracts/jsonschema/server-event.schema.json"
CLIENT_SCHEMA_PATH = "contracts/jsonschema/client-event.schema.json"
ENUM_KEY = "enum"
ANY_OF_KEY = "anyOf"
# A schema rejects a value outside its bounds: raising or dropping an upper bound loosens it,
# and so does lowering or dropping a lower bound.
UPPER_BOUNDS = ("maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties")
LOWER_BOUNDS = ("minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties")
# Keywords that narrow what a schema accepts; any change or addition of one counts as stricter.
NARROWING_KEYS = ("pattern", "format", "multipleOf", "uniqueItems")
# The last step of a flattened path: `.field` or `|tag`, and the path it hangs from.
BRANCH_STEP = "|"
LAST_STEP = re.compile(r"(?P<parent>.*)(?P<sep>[.|])[^.|\[\]{}]+")
type JsonObject = dict[str, Any]
# (path, keyword, value in the stricter schema, value in the looser one)
type Loosening = tuple[str, str, object, object]


def _flatten(node: object, path: str, out: dict[str, JsonObject]) -> dict[str, JsonObject]:
    """Map every sub-schema to a stable path: `.field`, `[]` for items, `{}` for dict values, `|tag` for a branch."""
    if not isinstance(node, dict):
        return out
    out[path] = node
    for name, child in node.get("properties", {}).items():
        _flatten(child, f"{path}.{name}", out)
    for key, suffix in (("items", "[]"), ("additionalProperties", "{}")):
        _flatten(node.get(key), f"{path}{suffix}", out)
    for key in ("oneOf", "anyOf"):
        for index, branch in enumerate(node.get(key, [])):
            # Event variants are keyed by their `type` tag, so adding or reordering one moves nothing.
            tag = branch.get("properties", {}).get("type", {}).get("const", index)
            _flatten(branch, f"{path}|{tag}", out)
    return out


def _loosened(strict: dict[str, JsonObject], loose: dict[str, JsonObject]) -> list[Loosening]:
    """List each sub-schema both sides share where `loose` accepts a value `strict` rejects."""
    found: list[Loosening] = []
    for path, before in strict.items():
        after = loose.get(path)
        if after is None or _fits_a_branch(before, after, path):
            continue
        keys = [key for key in ("type", "const") if before.get(key) != after.get(key)]
        if (before.get("type"), after.get("type")) == ("number", "integer"):
            keys.remove("type")  # every integer is a number
        if ENUM_KEY in before and (ENUM_KEY not in after or not set(after[ENUM_KEY]) <= set(before[ENUM_KEY])):
            keys.append(ENUM_KEY)
        keys += [
            key
            for key in (*UPPER_BOUNDS, *LOWER_BOUNDS, *NARROWING_KEYS)
            if key in before and not _keeps_bound(key, before, after)
        ]
        if not set(before.get("required", [])) <= set(after.get("required", [])):
            keys.append("required")
        found += [(path, key, before.get(key), after.get(key)) for key in keys]
    return found


def _fits_a_branch(strict: JsonObject, loose: JsonObject, path: str) -> bool:
    """Whether `loose` became one branch of the union `strict`, as `X` -> `X | None` does."""
    return (
        ANY_OF_KEY in strict
        and ANY_OF_KEY not in loose
        and any(not _loosened(_flatten(branch, path, {}), _flatten(loose, path, {})) for branch in strict[ANY_OF_KEY])
    )


def breaking_changes(old: JsonObject, new: JsonObject) -> list[str]:
    """List the server-event changes in `new` that make a page built against `old` reject a message."""
    old_nodes, new_nodes = _flatten(old, "$", {}), _flatten(new, "$", {})
    removed = [f"{path}: removed" for path in old_nodes if path not in new_nodes]
    return removed + [f"{path}: {key} {was!r} -> {now!r}" for path, key, was, now in _loosened(old_nodes, new_nodes)]


def rejected_client_events(old: JsonObject, new: JsonObject) -> list[str]:
    """List the client-event changes in `new` that make the server reject what a page built against `old` sends.

    The mirror of `breaking_changes`: here the new schema must accept all the old one did.
    """
    old_nodes, new_nodes = _flatten(old, "$", {}), _flatten(new, "$", {})
    removed = [f"{path}: removed" for path in old_nodes if path not in new_nodes and _rejects_removal(path, new_nodes)]
    return removed + [f"{path}: {key} {was!r} -> {now!r}" for path, key, now, was in _loosened(new_nodes, old_nodes)]


def _rejects_removal(path: str, new_nodes: dict[str, JsonObject]) -> bool:
    """A gone branch rejects what matched it; a gone field is dropped unless its object is closed."""
    step = LAST_STEP.fullmatch(path)
    if step is None or (parent := new_nodes.get(step["parent"])) is None:
        return False  # a looser items schema, or under something already reported
    return step["sep"] == BRANCH_STEP or parent.get("additionalProperties") is False


def _keeps_bound(key: str, before: JsonObject, after: JsonObject) -> bool:
    if key not in after:
        return False
    if key in UPPER_BOUNDS:
        return after[key] <= before[key]
    if key in LOWER_BOUNDS:
        return after[key] >= before[key]
    return after[key] == before[key]


def _git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=REPO_ROOT, check=True, capture_output=True, text=True).stdout


CHECKS: dict[str, Callable[[JsonObject, JsonObject], list[str]]] = {
    SERVER_SCHEMA_PATH: breaking_changes,
    CLIENT_SCHEMA_PATH: rejected_client_events,
}


def main() -> int:
    """Compare the working tree's event schemas with the ones at the merge base with origin/main."""
    try:
        base = _git("merge-base", "HEAD", "origin/main").strip()
    except subprocess.CalledProcessError:
        print("No merge base with origin/main: fetch it (actions/checkout fetch-depth: 0).", file=sys.stderr)
        return 1
    schemas = {
        path: (json.loads(_git("show", f"{base}:{path}")), json.loads((REPO_ROOT / path).read_text()))
        for path in CHECKS
    }
    problems = [f"{Path(path).name} {problem}" for path, check in CHECKS.items() for problem in check(*schemas[path])]
    # The version lives in the server schema. Commits before it existed count as 0.
    old_server, new_server = schemas[SERVER_SCHEMA_PATH]
    if problems and old_server.get(PROTOCOL_VERSION_KEY, 0) == new_server.get(PROTOCOL_VERSION_KEY):
        print(
            f"Events changed in a way that breaks pages loaded from main at {base[:7]}:\n  "
            + "\n  ".join(problems)
            + "\nBump PROTOCOL_VERSION in backend/app/rooms/protocol.py and run `just generate-contracts`.",
            file=sys.stderr,
        )
        return 1
    print(f"✓ Events stay compatible with pages loaded from main at {base[:7]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
