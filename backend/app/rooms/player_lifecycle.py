"""Player join/leave and host-transfer helpers for game rooms."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import time
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Literal

from app.core.avatar import AVATAR_COLOR_TOKENS, pick_avatar_color
from app.core.config import settings
from app.core.types import GamePhase
from app.rooms import rounds
from app.rooms.protocol import (
    NAME_JOINERS,
    PLAYER_NAME_MAX_LENGTH,
    HostChangedEvent,
    PlayerLeftEvent,
    PlayerPresenceEvent,
)
from app.rooms.scheduler import create_logged_task

if TYPE_CHECKING:
    from fastapi import WebSocket

    from app.rooms.manager import GameRoom

logger = logging.getLogger(__name__)

type JoinRefusalCode = Literal["room_full", "kicked", "identity_conflict", "seats_busy"]
# Identity bindings kept for players who dropped without leaving. Each visitor who
# closes the tab leaves one, and every persist() writes them all, so past this many
# the earliest departures go, once they are older than the grace period.
MAX_ABSENT_BINDINGS = 40
_IDENTITY_CONFLICT_MESSAGE = "This player is already in use in another browser or account."
# How long a dropped player's binding is safe from trimming, so they can refresh
# or reconnect without anyone claiming their player_id.
ABSENT_BINDING_GRACE_SECONDS = 600


class JoinRefusedError(Exception):
    """A join the room refuses; handle_join sends `code` and `message` as the join_error."""

    def __init__(self, *, code: JoinRefusalCode, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class PlayerInfo:
    """Information about a player in a game room."""

    id: str
    name: str
    websocket: WebSocket
    # The name the player sent before unique_name numbered it; "" for observers and fixtures.
    chosen_name: str = ""
    last_activity: float = field(default_factory=time.time)
    # add_player always picks one; the default covers observers and test fixtures.
    color: str = AVATAR_COLOR_TOKENS[0]
    connected: bool = True


async def add_player(
    room: GameRoom,
    player_id: str,
    name: str,
    websocket: WebSocket,
    *,
    preferred_locale: str | None = None,
    preferred_color: str | None = None,
    rejoin_key: str | None = None,
) -> tuple[PlayerInfo, bool]:
    """Add or replace a player connection and report whether this restored the host.

    Raises JoinRefusedError when the room is full or the player may not take this player_id.
    """
    if player_id not in room.players and len(room.players) >= settings.max_players:
        raise JoinRefusedError(code="room_full", message=f"Room is full (maximum {settings.max_players} players)")

    key_hash = _check_identity(room, player_id, rejoin_key)

    if room.is_hibernated:
        logger.info("[GameRoom %s] Waking from hibernation", room.room_id)
        room.is_hibernated = False

    room.emptied_at = None

    is_reconnecting_host = player_id == room.last_host_id and player_id not in room.players

    # Colours are unique per room while there are enough: keep a reconnecting
    # player's colour, then the one the player picked if nobody has it, else the first free one.
    existing = room.players.get(player_id)
    used = {p.color for p in room.players.values() if p.id != player_id}
    if existing is not None:
        color = existing.color
    elif preferred_color in AVATAR_COLOR_TOKENS and preferred_color not in used:
        color = preferred_color
    else:
        color = pick_avatar_color(player_id, used)

    player = PlayerInfo(
        id=player_id,
        name=unique_name(room, player_id, name),
        chosen_name=name,
        websocket=websocket,
        last_activity=time.time(),
        color=color,
        connected=True,
    )
    room.players[player_id] = player
    room.metadata.seat_player(
        player_id,
        locale=preferred_locale or room.metadata.default_locale,
        rejoin_key_hash=key_hash,
    )

    _settle_host_on_join(room, player_id, player.name, is_reconnecting_host=is_reconnecting_host)
    # Emptying the room cancelled the return to the lobby; whoever comes back restarts it.
    if room.metadata.game_phase == GamePhase.FINAL_RESULTS and not room.scheduler.is_restart_pending():
        room.scheduler.schedule_restart()
    return player, is_reconnecting_host


def unique_name(room: GameRoom, player_id: str, name: str) -> str:
    """Return `name`, suffixed ("Sam 2", "Sam 3") when another seat in the room has it.

    Names compare case-insensitively and without joiners, and also against players who left this
    round, whose names stay in its results. A rejoining seat keeps the name it has when that is
    still free and the player sends the same name again, so a reconnect does not rename "Sam 2"
    to "Sam", while a player who typed "Room 42" and comes back as "Room" gets "Room".
    """
    others = [*room.players.values(), *room.departed_players.values()]
    taken = {_name_key(p.name) for p in others if p.id != player_id}

    def with_suffix(n: int) -> str:
        suffix = f" {n}"
        return name[: PLAYER_NAME_MAX_LENGTH - len(suffix)].rstrip() + suffix

    existing = room.players.get(player_id)
    if existing is not None and existing.chosen_name == name and _name_key(existing.name) not in taken:
        return existing.name
    # One more candidate than taken names, plus one in case `name` itself looks like "X 2".
    candidates = [name, *(with_suffix(n) for n in range(2, len(taken) + 3))]
    return next(c for c in candidates if _name_key(c) not in taken)


def _name_key(name: str) -> str:
    """What two names must differ in to tell their players apart."""
    return name.casefold().translate(dict.fromkeys(map(ord, NAME_JOINERS)))


def _check_identity(room: GameRoom, player_id: str, rejoin_key: str | None) -> str | None:
    """Refuse a join that may not take this player_id, and return the rejoin key's hash."""
    if player_id in room.kicked_ids:
        raise JoinRefusedError(code="kicked", message="You were removed from this room.")

    # player_ids are public, so the rejoin key is what stops a seat or host takeover:
    # a join for a known player_id must present the key its first join used.
    key_hash = hashlib.sha256(rejoin_key.encode()).hexdigest() if rejoin_key else None
    stored_hash = room.metadata.player_rejoin_keys.get(player_id)
    if stored_hash is not None and (key_hash is None or not hmac.compare_digest(stored_hash, key_hash)):
        raise JoinRefusedError(code="identity_conflict", message=_IDENTITY_CONFLICT_MESSAGE)

    # A new player_id adds a binding once it drops. While the absent bindings are
    # all recent, refuse newcomers rather than evict one, so a flood of throwaway
    # ids cannot free a real player's seat; the room opens again once they expire.
    if player_id not in room.players and stored_hash is None and seats_busy(room):
        raise JoinRefusedError(
            code="seats_busy", message="Too many players left this room just now. Try again in a few minutes."
        )
    return key_hash


def seats_busy(room: GameRoom) -> bool:
    """Return whether the room must refuse a newcomer because every spare binding is recent."""
    present = set(room.players)
    if len(room.metadata.absent_identities(present)) < MAX_ABSENT_BINDINGS:
        return False
    # Make room for a newcomer's binding among the expired ones.
    trim_absent_bindings(room, present, keep=MAX_ABSENT_BINDINGS - 1)
    return len(room.metadata.absent_identities(present)) >= MAX_ABSENT_BINDINGS


def trim_absent_bindings(room: GameRoom, present: set[str], *, keep: int = MAX_ABSENT_BINDINGS) -> None:
    """Drop the earliest departed players' bindings past `keep`, sparing those within the grace period."""
    bound = set(room.metadata.player_rejoin_keys)
    room.metadata.trim_absent_identities(
        present,
        keep=keep,
        now=time.time(),
        grace=ABSENT_BINDING_GRACE_SECONDS,
    )
    # player_ids are public: once the host's binding is gone, whoever joins with
    # that id next is a new player, not the host coming back.
    if room.last_host_id in bound - set(room.metadata.player_rejoin_keys):
        room.last_host_id = None


def _settle_host_on_join(
    room: GameRoom,
    player_id: str,
    name: str,
    *,
    is_reconnecting_host: bool,
) -> None:
    """Reclaim host for a returning last-host, or settle it for a room whose host is absent.

    Restoring on any (re)join by the last known host is order-independent, unlike
    `is_reconnecting_host`, which only holds when the old socket was already gone.
    Only the browser holding the player_id's rejoin key gets this far (`_check_identity`),
    and `last_host_id` is cleared once the host's binding goes.
    """
    if player_id == room.last_host_id:
        if room.pending_host_transfer:
            room.pending_host_transfer.cancel()
            room.pending_host_transfer = None
        room.host_id = player_id
        if is_reconnecting_host:
            logger.info(
                "[GameRoom %s] Host %s (%s) reconnected, host transfer cancelled",
                room.room_id,
                name,
                player_id,
            )
        return
    if room.host_id == player_id:
        # The host who held this player_id left for good; a newcomer reusing the
        # id never inherits the lingering role.
        room.host_id = None
    if room.pending_host_transfer is not None:
        pass  # the running grace window settles the host
    elif room.host_id is not None:
        host = room.players.get(room.host_id)
        if host is None or not host.connected:
            # An absent host (a restored room, or everyone dropped at once) keeps
            # the usual reconnect grace, then the role goes to someone present.
            restart_host_transfer(room, room.host_id)
    else:
        room.host_id = player_id
        room.last_host_id = player_id


async def remove_player(room: GameRoom, player_id: str, *, forget_identity: bool = False) -> None:
    """Remove a player and trigger delayed host transfer when required.

    The seat's identity binding (rejoin key) outlives a dropped
    connection, so nobody can claim the player_id while its owner refreshes.
    Only an explicit leave or a kick (`forget_identity`) releases it.
    """
    player = room.players.pop(player_id, None)
    if player is not None and player_id in room.metadata.player_assignments:
        room.departed_players[player_id] = player
    # Also drops them from the round, so a removed player (left/kicked/pruned)
    # is no longer treated as a current participant.
    room.metadata.forget_player(player_id, forget_identity=forget_identity)
    if forget_identity:
        if player_id == room.last_host_id:
            room.last_host_id = None  # as in trim_absent_bindings
    else:
        trim_absent_bindings(room, set(room.players))

    # Drop any kick vote targeting the leaver (otherwise it lingers with its
    # accumulated voters and would kick them the instant they rejoin) and remove
    # them from every other vote's voter set so departed players can't count
    # toward a threshold.
    room.active_kick_votes.pop(player_id, None)
    for vote in room.active_kick_votes.values():
        vote.voters.discard(player_id)

    # The leaver no longer blocks scoring, and without a second player the game cannot go on.
    if rounds.has_enough_players(room):
        _maybe_auto_score(room)
    else:
        await room.end_if_short_handed()

    if room.is_empty():
        room.emptied_at = time.time()
        room.scheduler.cancel_restart()
        logger.info("[GameRoom %s] Room is now empty, marked for hibernation/cleanup", room.room_id)

    if player_id != room.host_id:
        return

    if room.players:
        logger.info(
            "[GameRoom %s] Host disconnected, scheduling transfer in %sms...",
            room.room_id,
            settings.host_transfer_delay_ms,
        )
        restart_host_transfer(room, player_id)
        return

    room.host_id = None
    room.last_host_id = None


async def disconnect_player(room: GameRoom, player_id: str) -> None:
    """Handle a socket drop.

    In the lobby, remove the player outright; during a game keep them as a
    'reconnecting' presence so peers can keep playing.
    """
    player = room.players.get(player_id)
    if player is None:
        return

    if room.metadata.game_phase == GamePhase.LOBBY:
        await remove_player(room, player_id)
        await room.broadcast(PlayerLeftEvent(playerId=player_id))
        await room.persist()
        return

    # `player.connected` may already be False if a broadcast send to this
    # socket failed first (broadcast() marks it to stop retrying). That marks
    # the socket dead but does NOT run migration/presence — so we must not
    # early-return here, or a host whose send failed would never be replaced.
    # Double-invocation for the same live socket can't happen: on_disconnect
    # fires once per connection and handle_disconnect drops stale sockets.
    player.connected = False
    await room.broadcast(PlayerPresenceEvent(playerId=player_id, connected=False))

    # Host migration: keep the existing grace so a quick refresh keeps the role.
    if player_id == room.host_id and any(p.connected for p in room.players.values()):
        restart_host_transfer(room, player_id)

    # A now-disconnected non-submitter no longer blocks scoring.
    _maybe_auto_score(room)

    # If nobody is connected anymore, mark the room for hibernation/TTL cleanup.
    if room.is_empty():
        room.emptied_at = time.time()
        room.scheduler.cancel_restart()
    await room.persist()


async def prune_disconnected(room: GameRoom) -> None:
    """Remove all disconnected players (called at game start / restart)."""
    for player_id in [pid for pid, p in room.players.items() if not p.connected]:
        await remove_player(room, player_id)
        await room.broadcast(PlayerLeftEvent(playerId=player_id))


def _maybe_auto_score(room: GameRoom) -> None:
    """Score the round now if every connected player with a target has submitted.

    A player leaving/disconnecting mid-guessing is no longer "expected" to
    submit, so the remaining connected players may now all be done. The check
    is computed live (it ignores departed players) so scoring can trigger
    without waiting for the timeout and without a stale counter.
    """
    if room.metadata.game_phase == GamePhase.GUESSING and rounds.all_expected_guesses_submitted(room):
        create_logged_task(room.score_and_broadcast_round(), name=f"auto_score_{room.room_id}")


def restart_host_transfer(room: GameRoom, old_host_id: str) -> None:
    """Cancel any pending host transfer and start a fresh grace window."""
    if room.pending_host_transfer:
        room.pending_host_transfer.cancel()
    room.pending_host_transfer = create_logged_task(
        delayed_host_transfer(room, old_host_id),
        name=f"host_transfer_{room.room_id}",
    )


async def delayed_host_transfer(room: GameRoom, old_host_id: str) -> None:
    """Transfer host after a delay, allowing time for reconnection."""
    try:
        await asyncio.sleep(settings.host_transfer_delay_ms / 1000)

        old_host = room.players.get(old_host_id)
        # A connected player under the old id is the host back, unless the id changed hands.
        if old_host is not None and old_host.connected and old_host_id == room.last_host_id:
            logger.info("[GameRoom %s] Host reconnected, cancelling transfer", room.room_id)
            room.host_id = old_host_id
            return

        new_host = next((player for player in room.players.values() if player.connected), None)
        if new_host is not None:
            room.host_id = new_host.id
            room.last_host_id = new_host.id
            await room.broadcast(HostChangedEvent(newHostId=new_host.id))
            await room.persist()
            logger.info("[GameRoom %s] Host transferred to %s (%s)", room.room_id, new_host.name, new_host.id)
            return

        # Nobody is connected. A host who only dropped keeps the role so they can
        # reclaim it; the next joiner restarts the grace window if they don't.
        if old_host is None:
            room.host_id = None
            room.last_host_id = None
        # Free the slot before the save: a join during it must start a new grace window.
        if room.pending_host_transfer is asyncio.current_task():
            room.pending_host_transfer = None
        await room.persist()
    except asyncio.CancelledError:
        logger.info("[GameRoom %s] Host transfer cancelled (host reconnected)", room.room_id)
    finally:
        # Only clear the field if it still points at *this* task. A cancelled
        # transfer may have already been replaced by a newer one; nulling it
        # unconditionally would orphan that replacement.
        if room.pending_host_transfer is asyncio.current_task():
            room.pending_host_transfer = None


def update_player_activity(room: GameRoom, player_id: str) -> None:
    """Update the last activity timestamp for a player."""
    if player_id in room.players:
        room.players[player_id].last_activity = time.time()


def is_host(room: GameRoom, player_id: str | None) -> bool:
    """Return whether the given player currently owns the room."""
    return bool(player_id and room.host_id and player_id == room.host_id)
