"""Action handlers for room websocket sessions."""

from __future__ import annotations

import logging
import time
from typing import TYPE_CHECKING, Any

from app.core.config import settings
from app.core.types import GamePhase
from app.rooms import kick_vote, player_lifecycle, rounds
from app.rooms.player_lifecycle import JoinRefusedError
from app.rooms.protocol import (
    OBSERVER_ID,
    DefaultLocaleUpdateServerEvent,
    DrawStrokePartialEvent,
    HostRestoredEvent,
    JoinErrorEvent,
    PlayerJoinedEvent,
    PlayerLeftEvent,
    ReactionReceivedServerEvent,
    StrokeFragment,
    send_ws_message,
)

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from app.rooms.manager import GameRoom
    from app.rooms.protocol import (
        AdvanceRoundEvent,
        CastKickVoteEvent,
        ClientEventModel,
        DefaultLocaleUpdateEvent,
        DrawpadClearEvent,
        DrawStrokeEvent,
        GameSettingsEventModel,
        HoldResultsEvent,
        InitiateKickEvent,
        JoinEvent,
        LeaveEvent,
        PadVisibilityEvent,
        PlayerReadyEvent,
        PrivacyChangedEvent,
        ReactionSendEvent,
        RequestGameStateEvent,
        RestartGameEvent,
        SettingsUpdateEvent,
        StartGameEvent,
        SubmitGuessEvent,
        WatchEvent,
        WebSocketMessage,
    )
    from app.rooms.session import RoomWebSocketSession

logger = logging.getLogger(__name__)

type _Handler = Callable[[RoomWebSocketSession, Any], Awaitable[None]]


async def require_host(session: RoomWebSocketSession, action: str) -> bool:
    """Return whether a host-only action may continue."""
    if session.is_host():
        return True
    logger.info("[Server] Ignored %s from non-host connection", action)
    await session.send_error("permission_error", "host_only", f"Only the host can {action}.")
    return False


async def broadcast_and_persist(session: RoomWebSocketSession, event: WebSocketMessage) -> None:
    """Broadcast an event to the room and persist the updated state."""
    await session.room.broadcast(event)
    await session.room.persist()


def _with_stored_settings[T: GameSettingsEventModel](event: T, room: GameRoom) -> T:
    """Return a copy of a settings event that carries the room's stored settings."""
    metadata = room.metadata
    return event.model_copy(
        update={
            "difficulty": metadata.difficulty,
            "rounds": metadata.max_rounds,
            "drawing_time_limit": metadata.drawing_time_limit,
            "guessing_time_limit": metadata.guessing_time_limit,
        },
    )


async def handle_join(session: RoomWebSocketSession, event: JoinEvent) -> None:
    """Handle a join event for one websocket session."""
    # Block brand-new players mid-round, but always let an existing participant
    # reconnect (e.g. after a page refresh). A participant still holds a seat
    # (dropped, not removed) and was dealt a card for the current round; a
    # player who left or was kicked keeps the card for scoring but not the seat.
    room = session.room
    is_rejoining_participant = event.player_id in room.players and event.player_id in room.metadata.player_assignments
    if room.metadata.game_phase in (GamePhase.DRAWING, GamePhase.GUESSING) and not is_rejoining_participant:
        await send_ws_message(
            session.websocket,
            JoinErrorEvent(
                error="game_in_progress",
                message="This round is already in progress. You can join for the next round.",
            ),
        )
        return

    try:
        _player, is_reconnecting_host = await player_lifecycle.add_player(
            session.room,
            event.player_id,
            event.name,
            session.websocket,
            preferred_locale=session.resolve_join_locale(event.preferred_locale),
            user_id=session.current_user.id if session.current_user is not None else None,
            preferred_color=event.preferred_color,
            rejoin_key=event.rejoin_key,
        )
    except JoinRefusedError as exc:
        logger.warning("[Server] Player %s (%s) cannot join: %s", event.name, event.player_id, exc.code)
        await send_ws_message(
            session.websocket,
            JoinErrorEvent(error=exc.code, message=exc.message),
        )
        await session.websocket.close(code=1008, reason=exc.message)
        return

    session.player_id = event.player_id
    await session.room.broadcast(
        PlayerJoinedEvent(
            playerId=event.player_id,
            name=event.name,
            players=session.room.get_player_list(),
            isHost=event.player_id == session.room.host_id,
        ),
    )
    if is_reconnecting_host:
        await send_ws_message(session.websocket, HostRestoredEvent(message="You are still the host"))
    await session.room.persist()


async def handle_start_game(session: RoomWebSocketSession, event: StartGameEvent) -> None:
    """Handle a start-game event."""
    if not await require_host(session, "start the game"):
        return
    if session.room.metadata.game_phase == GamePhase.FINAL_RESULTS:
        # The rematch: back to the lobby, then straight into a game with the same settings.
        await session.room.restart_game()
    if not rounds.has_enough_players(session.room) or session.room.metadata.game_phase != GamePhase.LOBBY:
        return
    if session.room.scheduler.is_next_round_pending():
        return
    rounds.configure_game(
        session.room,
        drawing_time_limit=event.drawing_time_limit,
        guessing_time_limit=event.guessing_time_limit,
        difficulty=event.difficulty,
        max_rounds=event.rounds,
    )
    await broadcast_and_persist(session, _with_stored_settings(event, session.room))
    session.room.scheduler.schedule_first_round()


async def handle_player_ready(session: RoomWebSocketSession, event: PlayerReadyEvent) -> None:
    """Handle a player-ready event."""
    if event.player_id != session.player_id:
        await session.send_error("player_ready_error", "invalid_player", "Ready updates must match your connection.")
        return
    # Drawing: done early. Final results: ready for a rematch, which the host starts.
    if session.room.metadata.game_phase not in (GamePhase.DRAWING, GamePhase.FINAL_RESULTS):
        return
    ready_status = rounds.mark_player_ready(session.room, event.player_id)
    await broadcast_and_persist(session, ready_status)

    if session.room.metadata.game_phase == GamePhase.DRAWING and rounds.all_connected_players_ready(session.room):
        await session.room.enter_guessing()


async def handle_submit_guess(session: RoomWebSocketSession, event: SubmitGuessEvent) -> None:
    """Handle a submit-guess event."""
    if event.player_id != session.player_id:
        await session.send_error(
            "submit_guess_error",
            "invalid_player",
            "Guess submissions must match your connection.",
        )
        return
    if rounds.record_guess_submission(
        session.room,
        player_id=event.player_id,
        target_player_id=event.target_player_id,
        guesses=event.guesses,
    ):
        await session.room.score_and_broadcast_round()


async def handle_restart_game(session: RoomWebSocketSession, event: RestartGameEvent) -> None:
    """Handle a restart-game event."""
    if not await require_host(session, "restart the game"):
        return
    del event
    await session.room.restart_game()


async def handle_hold_results(session: RoomWebSocketSession, event: HoldResultsEvent) -> None:
    """Keep the round results up for the hold's cap; once per round, so the room never stalls."""
    del event
    if not await require_host(session, "hold the round results"):
        return
    scheduler = session.room.scheduler
    if session.room.metadata.game_phase != GamePhase.ROUND_RESULTS or not scheduler.hold_next_round():
        return
    if scheduler.results_timer is not None:
        await session.room.broadcast(scheduler.results_timer)


async def handle_advance_round(session: RoomWebSocketSession, event: AdvanceRoundEvent) -> None:
    """Start the next round now; ignored once the results deadline has fired."""
    del event
    if not await require_host(session, "start the next round"):
        return
    if session.room.metadata.game_phase == GamePhase.ROUND_RESULTS:
        session.room.scheduler.advance_next_round()


async def handle_settings_update(session: RoomWebSocketSession, event: SettingsUpdateEvent) -> None:
    """Handle a settings-update event."""
    if not await require_host(session, "update room settings"):
        return
    room = session.room
    if room.metadata.game_phase != GamePhase.LOBBY:
        return
    room.metadata.difficulty = event.difficulty or room.metadata.difficulty
    room.metadata.max_rounds = event.rounds or room.metadata.max_rounds
    room.metadata.drawing_time_limit = event.drawing_time_limit or room.metadata.drawing_time_limit
    room.metadata.guessing_time_limit = event.guessing_time_limit or room.metadata.guessing_time_limit
    await broadcast_and_persist(session, _with_stored_settings(event, room))


async def handle_default_locale_update(session: RoomWebSocketSession, event: DefaultLocaleUpdateEvent) -> None:
    """Handle a default-locale update event."""
    if not await require_host(session, "update the room default locale"):
        return
    if session.room.metadata.game_phase != GamePhase.LOBBY:
        return
    session.room.metadata.default_locale = event.locale
    await broadcast_and_persist(session, DefaultLocaleUpdateServerEvent(locale=event.locale))


async def handle_drawpad_clear(session: RoomWebSocketSession, event: DrawpadClearEvent) -> None:
    """Handle a drawpad-clear event."""
    if not await require_host(session, "clear the drawpad"):
        return
    await session.room.clear_and_broadcast_lobby(event)


async def handle_pad_visibility(session: RoomWebSocketSession, event: PadVisibilityEvent) -> None:
    """Handle a pad-visibility event."""
    if not await require_host(session, "change pad visibility"):
        return
    session.room.metadata.pad_visibility = event.visible
    await broadcast_and_persist(session, event)


async def handle_privacy_changed(session: RoomWebSocketSession, event: PrivacyChangedEvent) -> None:
    """Handle a privacy-changed event."""
    if not await require_host(session, "change room privacy"):
        return
    session.room.metadata.is_private = event.is_private
    await session.room.persist()


async def handle_initiate_kick(session: RoomWebSocketSession, event: InitiateKickEvent) -> None:
    """Handle initiating a kick vote."""
    if session.player_id is None:
        return
    if error := await kick_vote.initiate_kick_vote(session.room, session.player_id, event.target_player_id):
        await session.send_error("kick_error", error, "")


async def handle_cast_kick_vote(session: RoomWebSocketSession, event: CastKickVoteEvent) -> None:
    """Handle casting a kick vote."""
    if session.player_id is None:
        return
    if error := await kick_vote.cast_kick_vote(session.room, session.player_id, event.target_player_id):
        await session.send_error("kick_error", error, "")


async def handle_request_game_state(session: RoomWebSocketSession, event: RequestGameStateEvent) -> None:
    """Handle a request-game-state event."""
    del event
    if not session.state_request_allowed():
        return
    await send_ws_message(session.websocket, session.room.room_state_event(for_player_id=session.player_id))


async def handle_watch(session: RoomWebSocketSession, event: WatchEvent) -> None:
    """Register the connection as a spectator, then send it a fresh snapshot."""
    del event
    if session.player_id is not None or session.is_observer:
        return
    if not session.room.add_observer(session.websocket):
        message = "This room has as many spectators as it allows."
        await send_ws_message(session.websocket, JoinErrorEvent(error="spectators_full", message=message))
        await session.websocket.close(code=1008, reason=message)
        return
    session.is_observer = True
    # The only snapshot this connection gets: it now also receives every broadcast.
    await send_ws_message(session.websocket, session.room.room_state_event())


async def handle_draw_stroke(session: RoomWebSocketSession, event: DrawStrokeEvent | DrawStrokePartialEvent) -> None:
    """Handle a draw-stroke event.

    The in-game path carries the finished drawing as an image data URL, accepted only
    while the sender is still drawing and relayed with the sender's id; retain the
    latest one per player so reconnecting clients recover it via room_state. The lobby shared
    drawpad sends vector `stroke` fragments; fold those into the room's authoritative
    stroke list so late joiners hydrate the collective doodle via room_state, and
    relay them in the room's next `draw_stroke_batch`.
    """
    if session.player_id is None:
        return
    # Clients pick the drawing to show from the relayed playerId, so it must be
    # the sender's own: a forged id would overwrite another player's drawing.
    event.player_id = session.player_id
    if isinstance(event, DrawStrokePartialEvent):
        # Only the lobby's shared drawpad sends fragments.
        if session.room.metadata.game_phase != GamePhase.LOBBY:
            return
        if event.stroke is not None:
            session.room.apply_lobby_partial(session.player_id, event.stroke, is_start=event.stroke_start)
            session.room.queue_lobby_fragment(
                StrokeFragment(player_id=session.player_id, stroke=event.stroke, stroke_start=event.stroke_start)
            )
        return
    metadata = session.room.metadata
    if metadata.game_phase != GamePhase.DRAWING or session.player_id in metadata.ready_players:
        return
    if metadata.round_start_time is None or time.time() * 1000 >= metadata.round_start_time + 1000 * (
        (metadata.drawing_time_limit or rounds.DEFAULT_DRAWING_SECONDS) + settings.drawing_to_guessing_buffer_seconds
    ):
        return
    session.room.round_drawings[session.player_id] = event.drawing
    await session.room.broadcast(event)


async def handle_reaction_send(session: RoomWebSocketSession, event: ReactionSendEvent) -> None:
    """Broadcast an ephemeral drawing reaction to everyone in the room (sender included)."""
    # Reactions go to a drawing on the round-results wall, named by its player. Anything
    # else would only add relay load (from up to max_observers spectator sockets, too).
    room = session.room
    if (
        (session.player_id is None and not session.is_observer)
        or room.metadata.game_phase != GamePhase.ROUND_RESULTS
        or event.drawing_id not in room.players
        or event.drawing_id not in room.round_drawings
    ):
        return
    # Spectators react on the wall but don't vote for the crowd favorite: the award ranks
    # distinct reactors, and anyone can open up to max_observers anonymous spectator sockets.
    if session.player_id is not None:
        rounds.record_reaction(
            session.room, sender_id=session.player_id, drawing_id=event.drawing_id, key=event.reaction_key
        )
    await session.room.broadcast(
        ReactionReceivedServerEvent(
            drawingId=event.drawing_id,
            reactionKey=event.reaction_key,
            senderId=session.player_id or OBSERVER_ID,
        ),
    )


async def handle_disconnect(session: RoomWebSocketSession) -> None:
    """Handle a dropped socket.

    Mark the player reconnecting (mid-game) or remove them (lobby); an explicit
    leave goes through handle_leave instead.
    """
    if session.is_observer:
        session.room.remove_observer(session.websocket)
        return
    if session.player_id is None:
        return
    # On reconnect (e.g. a page refresh) a newer socket may already have re-added
    # this player. If the room's player is now bound to a different websocket,
    # this is the stale connection tearing down — leave the live one intact.
    current = session.room.players.get(session.player_id)
    if current is not None and current.websocket is not session.websocket:
        return
    await player_lifecycle.disconnect_player(session.room, session.player_id)


async def handle_leave(session: RoomWebSocketSession, event: LeaveEvent) -> None:
    """Handle an explicit, intentional leave — remove the player right away."""
    del event
    if session.player_id is None:
        return
    player_id, session.player_id = session.player_id, None
    await player_lifecycle.remove_player(session.room, player_id, forget_identity=True)
    await broadcast_and_persist(session, PlayerLeftEvent(playerId=player_id))


# Dispatch table mapping event type strings to their handler functions.
# Events not listed here (round_complete, game_complete, heartbeat) are
# server-originated echoes that require no server-side action.
_HANDLERS: dict[str, _Handler] = {
    "join": handle_join,
    "leave": handle_leave,
    "start_game": handle_start_game,
    "player_ready": handle_player_ready,
    "submit_guess": handle_submit_guess,
    "restart_game": handle_restart_game,
    "hold_results": handle_hold_results,
    "advance_round": handle_advance_round,
    "settings_update": handle_settings_update,
    "default_locale_update": handle_default_locale_update,
    "draw_stroke": handle_draw_stroke,
    "draw_stroke_partial": handle_draw_stroke,
    "drawpad_clear": handle_drawpad_clear,
    "pad_visibility": handle_pad_visibility,
    "privacy_changed": handle_privacy_changed,
    "initiate_kick": handle_initiate_kick,
    "cast_kick_vote": handle_cast_kick_vote,
    "request_game_state": handle_request_game_state,
    "watch": handle_watch,
    "reaction_send": handle_reaction_send,
}


async def dispatch_event(session: RoomWebSocketSession, event: ClientEventModel) -> None:
    """Dispatch a parsed client event to its handler."""
    handler = _HANDLERS.get(event.type)
    if handler:
        await handler(session, event)
