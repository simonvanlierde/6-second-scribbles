"""WebSocket session handling for game rooms."""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING

from pydantic import ValidationError

from app.core.config import settings
from app.rooms import player_lifecycle
from app.rooms.actions import (
    dispatch_event,
    handle_disconnect,
)
from app.rooms.manager import RateWindow
from app.rooms.protocol import (
    JOIN_EVENT_TYPE,
    ErrorEventType,
    ReactionSendEvent,
    make_error_event,
    parse_client_event,
    send_ws_message,
)

if TYPE_CHECKING:
    from fastapi import WebSocket

    from app.core.types import LanguageCode
    from app.rooms.manager import GameRoom
    from app.rooms.protocol import ClientEventModel
    from app.users.models import User

logger = logging.getLogger(__name__)

# A spectator watches and reacts to drawings: anything else it sends is refused.
OBSERVER_EVENT_TYPES = frozenset({"heartbeat", "leave", "reaction_send", "request_game_state", "watch"})
CONNECTION_JOIN_TIMEOUT_SECONDS = 10
DRAW_EVENT_TYPES = frozenset({"draw_stroke", "draw_stroke_partial"})


class RoomWebSocketSession:
    """Own a single accepted websocket connection for a room."""

    def __init__(self, room: GameRoom, websocket: WebSocket, *, current_user: User | None = None) -> None:
        self.room = room
        self.websocket = websocket
        self.player_id: str | None = None
        self.is_observer = False
        self.current_user = current_user
        self._draw_window = RateWindow()
        self._event_window = RateWindow()
        self._reaction_window = RateWindow()
        self._state_window = RateWindow()

    def resolve_join_locale(self, preferred_locale: LanguageCode | None) -> LanguageCode:
        """Choose the effective locale for this websocket player."""
        if preferred_locale:
            return preferred_locale
        if self.current_user is not None:
            return self.current_user.preferred_locale
        return self.room.metadata.default_locale

    async def run(self) -> None:
        """Process messages until disconnect.

        Nothing is sent on connect: the room snapshot is the reply to the
        ``request_game_state`` or ``watch`` a client sends first, so it arrives once.
        """
        join_deadline = asyncio.get_running_loop().time() + CONNECTION_JOIN_TIMEOUT_SECONDS
        try:
            while True:
                deadline = None if self.player_id is not None or self.is_observer else join_deadline
                async with asyncio.timeout_at(deadline):
                    payload = await self.websocket.receive_text()
                    # Reject oversized frames before any JSON parsing/validation work.
                    if len(payload) > settings.ws_max_message_bytes:
                        await self.send_error("protocol_error", "payload_too_large", "Message too large.")
                        continue
                    await self.handle(payload)
        except TimeoutError:
            await self.websocket.close(code=1008, reason="Connection timed out before joining.")

    def state_request_allowed(self) -> bool:
        """Return whether another full room_state fits the per-connection rate window.

        Each reply carries every drawing of the game, so unthrottled requests are
        an easy way to keep the worker busy.
        """
        return self._state_window.allow(settings.ws_state_requests_per_window, settings.ws_state_window_seconds)

    def _within_budget(self, event: ClientEventModel) -> bool:
        """Count the event against its rate window and return whether it may go on.

        Every event a client sends may fan out to the whole room on this one worker, so
        each connection gets a budget. Draw events have their own, larger one, and
        reactions their own, so a burst of taps never drops a ready, guess or leave.
        """
        if event.type in DRAW_EVENT_TYPES:
            return self._draw_window.allow(settings.ws_draw_messages_per_window, settings.ws_draw_window_seconds)
        limit, seconds = settings.ws_event_messages_per_window, settings.ws_event_window_seconds
        if not isinstance(event, ReactionSendEvent):
            return self._event_window.allow(limit, seconds)
        if not self._reaction_window.allow(limit, seconds):
            return False
        # One person can open max_observers spectator sockets, so a room's spectators
        # also share one connection's reaction budget between them.
        return not self.is_observer or self.room.observer_reaction_window.allow(limit, seconds)

    async def handle(self, payload: object) -> None:
        """Parse one inbound message and dispatch it."""
        try:
            event = parse_client_event(payload)
        except (ValidationError, TypeError, ValueError) as exc:
            logger.info("[Server] Rejected malformed websocket payload: %s", exc)
            await self.send_error("protocol_error", "invalid_payload", "Invalid websocket payload.")
            return
        # A fault past parsing is a server bug, not a bad payload: log it with its traceback.
        try:
            # The excess is dropped silently: a legitimate fast client is never disconnected.
            if not self._within_budget(event):
                return
            if self.is_observer and event.type not in OBSERVER_EVENT_TYPES:
                await self.send_error("permission_error", "spectator", "Spectators cannot take part in the game.")
                return
            if event.type == JOIN_EVENT_TYPE and self.player_id is not None:
                await self.send_error("permission_error", "already_joined", "This connection already has a player.")
                return
            if self.player_id is not None:
                player = self.room.players.get(self.player_id)
                if player is None or not player.connected or player.websocket is not self.websocket:
                    await self.websocket.close(code=1008, reason="Player connection was replaced or removed.")
                    return
            if event.type != JOIN_EVENT_TYPE and self.player_id is not None:
                player_lifecycle.update_player_activity(self.room, self.player_id)
            await dispatch_event(self, event)
        except Exception:
            logger.exception("[Server] Error processing websocket message")

    async def on_disconnect(self) -> None:
        """Remove the session player or spectator from the room and broadcast departure."""
        await handle_disconnect(self)

    def is_host(self) -> bool:
        """Return whether this connection currently belongs to the host."""
        return player_lifecycle.is_host(self.room, self.player_id)

    async def send_error(self, event_type: ErrorEventType, error: str, message: str) -> None:
        """Send a recoverable protocol error without closing the connection."""
        await send_ws_message(
            self.websocket,
            make_error_event(event_type, error=error, message=message),
        )
