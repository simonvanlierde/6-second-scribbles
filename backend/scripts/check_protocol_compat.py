"""Fail when the server-event schema breaks open pages without a PROTOCOL_VERSION bump.

Compares contracts/jsonschema/server-event.schema.json with the same file where this branch
left origin/main. Prod deploys from main, so any main commit may have served the page that is
open now. Such a page drops a whole message when a field it requires is gone or no longer
required, a type or const changed, or an enum gained a value (contracts/README.md). That change
needs a new PROTOCOL_VERSION, so those pages offer a reload instead.

Checks types, consts, enums and required fields; not bounds such as minimum or maxLength.

Run from the backend directory:
    uv run python -m scripts.check_protocol_compat
"""

# ruff: noqa: T201, S603, S607 # a CLI that prints and runs git with a fixed argv

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

from scripts.generate_contracts import PROTOCOL_VERSION_KEY

REPO_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = "contracts/jsonschema/server-event.schema.json"
ENUM_KEY = "enum"
type JsonObject = dict[str, Any]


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


def breaking_changes(old: JsonObject, new: JsonObject) -> list[str]:
    """List the changes in `new` that make a page built against `old` reject a message."""
    old_nodes, new_nodes = _flatten(old, "$", {}), _flatten(new, "$", {})
    problems: list[str] = []
    for path, before in old_nodes.items():
        after = new_nodes.get(path)
        if after is None:
            problems.append(f"{path}: removed")
            continue
        problems.extend(
            f"{path}: {key} {before.get(key)!r} -> {after.get(key)!r}"
            for key in ("type", "const")
            if before.get(key) != after.get(key)
        )
        if ENUM_KEY in before and (ENUM_KEY not in after or not set(after[ENUM_KEY]) <= set(before[ENUM_KEY])):
            problems.append(f"{path}: enum {before[ENUM_KEY]!r} -> {after.get(ENUM_KEY)!r}")
        if dropped := set(before.get("required", [])) - set(after.get("required", [])):
            problems.append(f"{path}: no longer required {sorted(dropped)!r}")
    return problems


def _git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=REPO_ROOT, check=True, capture_output=True, text=True).stdout


def main() -> int:
    """Compare the working tree's server schema with the one at the merge base with origin/main."""
    try:
        base = _git("merge-base", "HEAD", "origin/main").strip()
    except subprocess.CalledProcessError:
        print("No merge base with origin/main: fetch it (actions/checkout fetch-depth: 0).", file=sys.stderr)
        return 1
    old = json.loads(_git("show", f"{base}:{SCHEMA_PATH}"))
    new = json.loads((REPO_ROOT / SCHEMA_PATH).read_text())
    problems = breaking_changes(old, new)
    # Commits before the version existed count as 0.
    if problems and old.get(PROTOCOL_VERSION_KEY, 0) == new.get(PROTOCOL_VERSION_KEY):
        print(
            f"Server events changed in a way that breaks pages loaded from main at {base[:7]}:\n  "
            + "\n  ".join(problems)
            + "\nBump PROTOCOL_VERSION in backend/app/rooms/protocol.py and run `just generate-contracts`.",
            file=sys.stderr,
        )
        return 1
    print(f"✓ Server events stay compatible with pages loaded from main at {base[:7]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
