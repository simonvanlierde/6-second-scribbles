"""WebSocket protocol models and serialization helpers."""

# ruff: noqa: D101

from __future__ import annotations

import json
import unicodedata
from typing import TYPE_CHECKING, Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, TypeAdapter, field_validator

from app.core.types import (
    Difficulty,
    GamePhase,
    LanguageCode,
    PositiveRoundLengthSeconds,
    RoundCount,
    RoundLengthSeconds,
)

if TYPE_CHECKING:
    from fastapi import WebSocket

type WebSocketMessage = BaseModel
JOIN_EVENT_TYPE = "join"
# Sent in room_state and baked into the frontend bundle through the contracts. Bump it when a
# server-event change breaks a page loaded before the deploy (contracts/README.md lists what does):
# such a page then offers a reload. `just check-contracts` fails if the schema breaks without a bump.
PROTOCOL_VERSION = 2

# Client-chosen ids are echoed into every roster and relay, so bound them; "" would
# pass for "not joined" in truthiness checks.
PlayerId = Annotated[str, Field(min_length=1, max_length=64)]
# The id that stands for every spectator, as the sender of their reactions.
OBSERVER_ID = "observer"
# A finished round drawing as the client encodes it (lib/drawingImage.ts). Anything
# else would be stored and replayed to every viewer as an <img> source.
DRAWING_DATA_URL_PATTERN = r"^data:image/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]*={0,2}$"
# Longest name clean_player_name keeps; the frontend's name inputs use the same limit. The wire
# bound stays at 80 so the client schema, and pages loaded before a deploy, stay as they were.
PLAYER_NAME_MAX_LENGTH = 20
# Thai, Devanagari or Hebrew stack two or three marks on a letter; more is a mark flood.
MAX_COMBINING_RUN = 4
# Letters that render as nothing, so a name made of them looks blank.
_BLANK_LETTERS = frozenset("\u115f\u1160\u2800\u3164\uffa0")
# A name needs one letter, number, punctuation mark or symbol (Unicode major categories).
_VISIBLE_CATEGORIES = frozenset("LNPS")  # cspell: disable-line
# ZWNJ and ZWJ shape Persian and Indic text and join emoji (U+1F9D1 U+200D U+1F3A8 is one
# artist), so they stay between two visible non-ASCII characters; in Latin text they only hide.
NAME_JOINERS = "\u200c\u200d"
# Tag digits, tag letters and the cancel tag spell a subdivision flag after U+1F3F4 (Scotland).
_FLAG_TAGS = frozenset(map(chr, [*range(0xE0030, 0xE003A), *range(0xE0061, 0xE007B), 0xE007F]))
_BLACK_FLAG = "\U0001f3f4"
_JOINABLE_CATEGORIES = frozenset("LMNPS")  # cspell: disable-line


def _joinable(char: str) -> bool:
    return ord(char) > 0x7F and unicodedata.category(char)[0] in _JOINABLE_CATEGORIES and char not in _BLANK_LETTERS


def clean_player_name(raw: str) -> str:
    """Return the name to show for `raw`, or raise ValueError when nothing visible is left.

    Drops control and format characters (bidi overrides and isolates, zero-width characters)
    except a joiner between two joinable characters and the tags of a flag, combining marks past
    MAX_COMBINING_RUN in a row and blank letters; folds whitespace runs to one space, then trims
    to PLAYER_NAME_MAX_LENGTH.
    """
    text = unicodedata.normalize("NFC", raw)
    kept: list[str] = []
    marks = 0
    for i, char in enumerate(text):
        if char.isspace():
            char = " "  # noqa: PLW2901 - tabs and newlines count as spaces
        category = unicodedata.category(char)
        if char in NAME_JOINERS:
            # The previous character must be the kept one, so a run of joiners keeps none.
            keep = bool(kept) and kept[-1] == text[i - 1] and _joinable(kept[-1])
            keep = keep and i + 1 < len(text) and _joinable(text[i + 1])
        elif char in _FLAG_TAGS:
            keep = bool(kept) and (kept[-1] == _BLACK_FLAG or kept[-1] in _FLAG_TAGS)
        else:
            keep = category not in {"Cc", "Cf"} and char not in _BLANK_LETTERS
        if not keep:
            continue
        marks = marks + 1 if category in {"Mn", "Me"} else 0
        if marks <= MAX_COMBINING_RUN:
            kept.append(char)
    name = " ".join("".join(kept).split())[:PLAYER_NAME_MAX_LENGTH].rstrip(" " + NAME_JOINERS)
    if not any(unicodedata.category(char)[0] in _VISIBLE_CATEGORIES for char in name):
        msg = "name has no visible characters"
        raise ValueError(msg)
    return name


PlayerName = Annotated[str, Field(max_length=80), AfterValidator(clean_player_name)]

# Same bound as ws_max_message_bytes: a longer drawing cannot arrive in one frame anyway.
MAX_DRAWING_CHARS = 64 * 1024


class ClientEventModel(BaseModel):
    """Base model for client websocket events."""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    # Each event narrows `type` to its own Literal. The checker sees a read-only property,
    # which a subclass may narrow; pydantic sees the field, so `type` stays first in the schemas.
    if TYPE_CHECKING:

        @property
        def type(self) -> str:
            """The event's discriminator, such as "join"."""
            ...
    else:
        type: str  # noqa: A001 - the wire field is named `type`


class ClientPlayerEventModel(ClientEventModel):
    """Client event with a required player id."""

    player_id: PlayerId = Field(alias="playerId")


class ClientTargetPlayerEventModel(ClientEventModel):
    """Client event with a required target player id."""

    target_player_id: PlayerId = Field(alias="targetPlayerId")


class JoinEvent(ClientPlayerEventModel):
    type: Literal["join"]
    name: PlayerName
    preferred_locale: LanguageCode | None = Field(default=None, alias="preferredLocale")
    preferred_color: str | None = Field(default=None, alias="preferredColor")
    # Client-held secret for this player_id. player_ids are public (every roster
    # lists them), so only this key proves a reconnect is the same browser.
    # Required: a seat made without one has no stored hash and anyone could take it over.
    rejoin_key: str = Field(alias="rejoinKey", min_length=1, max_length=128)


class GameSettingsEventModel(ClientEventModel):
    """Shared client payload fields for updating game settings."""

    difficulty: Difficulty | None = None
    rounds: RoundCount | None = None
    drawing_time_limit: RoundLengthSeconds | None = Field(default=None, alias="drawingTimeLimit")
    guessing_time_limit: RoundLengthSeconds | None = Field(default=None, alias="guessingTimeLimit")


class StartGameEvent(GameSettingsEventModel):
    type: Literal["start_game"]


class PlayerCardPayload(BaseModel):
    # populate_by_name lets this accept snake_case field names as well as the
    # camelCase aliases, so building a card from a snake_case model_dump (e.g.
    # PlayerPromptAssignmentState on reconnect) keeps categoryId/itemIds instead
    # of silently dropping them.
    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    category_id: int | None = Field(default=None, alias="categoryId")
    category: str
    item_ids: list[int] | None = Field(default=None, alias="itemIds")
    items: list[str]
    alternatives: dict[str, list[str]] | None = None


class PlayerReadyEvent(ClientPlayerEventModel):
    type: Literal["player_ready"]


# Server-only: the server moves rounds into guessing, clients never send this.
class StartGuessingEvent(ClientEventModel):
    type: Literal["start_guessing"]
    guessing_start_time: int | None = Field(default=None, alias="guessingStartTime")
    guess_targets: dict[str, str] = Field(default_factory=dict, alias="guessTargets")


class SubmitGuessEvent(ClientPlayerEventModel, ClientTargetPlayerEventModel):
    type: Literal["submit_guess"]
    # Bound the payload: scoring runs a synchronous O(guesses x targets) rapidfuzz
    # loop on the event loop, so an unbounded list would let one submission stall
    # every room on the worker. A round never has more than a handful of targets.
    guesses: list[Annotated[str, Field(max_length=100)]] = Field(default_factory=list, max_length=10)


class RestartGameEvent(ClientEventModel):
    type: Literal["restart_game"]


class HeartbeatEvent(ClientEventModel):
    type: Literal["heartbeat"]


class LeaveEvent(ClientEventModel):
    """An explicit, intentional leave — remove the player immediately."""

    type: Literal["leave"]


class WatchEvent(ClientEventModel):
    """Follow the room as a spectator: get its broadcasts without joining."""

    type: Literal["watch"]


class SettingsUpdateEvent(GameSettingsEventModel):
    type: Literal["settings_update"]


class DefaultLocaleUpdateEvent(ClientEventModel):
    type: Literal["default_locale_update"]
    locale: LanguageCode = "en"


class DrawStrokeEvent(ClientEventModel):
    """A player's finished round drawing; the server relays it with the sender's id."""

    type: Literal["draw_stroke"]
    player_id: PlayerId | None = Field(default=None, alias="playerId")
    drawing: str = Field(max_length=MAX_DRAWING_CHARS, pattern=DRAWING_DATA_URL_PATTERN)


# Lobby doodle points are flat integer lists, x0, y0, x1, y1, ..., each a fraction of
# the pad's width or height from 0 to PAD_SCALE, so a stroke lands in the same place
# on every pad size. Plain ints also validate far faster than one model per point.
PAD_SCALE = 10_000
PadCoordinate = Annotated[int, Field(ge=0, le=PAD_SCALE)]


class StrokeDelta(BaseModel):
    """A stroke fragment: only the points added since the previous partial.

    Sending deltas (rather than the whole growing point list every frame) keeps
    an in-progress stroke's relayed payload O(new points) instead of O(n^2).
    """

    color: str = Field(max_length=32)
    width: float = Field(gt=0, le=64)
    # Up to 1000 points, as x, y pairs.
    points: list[PadCoordinate] = Field(default_factory=list, max_length=2000)

    @field_validator("points")
    @classmethod
    def _whole_points(cls, points: list[int]) -> list[int]:
        if len(points) % 2:
            msg = "points holds x, y pairs"
            raise ValueError(msg)
        return points


class DrawStrokePartialEvent(ClientEventModel):
    type: Literal["draw_stroke_partial"]
    player_id: PlayerId | None = Field(default=None, alias="playerId")
    stroke: StrokeDelta | None = None
    # True on the first fragment of a stroke so relayed clients begin a fresh
    # stroke instead of appending the points to the previous one.
    stroke_start: bool = Field(default=False, alias="strokeStart")


class DrawStrokePayload(BaseModel):
    """A full shared-drawpad stroke the server reconstructs from partial fragments.

    Unlike ``StrokeDelta`` (a per-frame fragment, capped at 1000 points), this is a
    whole completed/in-progress stroke, so late joiners can hydrate the collective
    doodle from ``room_state`` instead of only seeing strokes drawn after they join.
    """

    model_config = ConfigDict(extra="forbid")

    color: str
    width: float
    # Flat x, y pairs in pad coordinates, as in StrokeDelta.
    points: list[int] = Field(default_factory=list)


class DrawpadClearEvent(ClientEventModel):
    type: Literal["drawpad_clear"]


class PadVisibilityEvent(ClientEventModel):
    type: Literal["pad_visibility"]
    visible: bool = True


class PrivacyChangedEvent(ClientEventModel):
    type: Literal["privacy_changed"]
    is_private: bool = Field(alias="isPrivate")


class InitiateKickEvent(ClientTargetPlayerEventModel):
    type: Literal["initiate_kick"]


class CastKickVoteEvent(ClientTargetPlayerEventModel):
    type: Literal["cast_kick_vote"]


class RequestGameStateEvent(ClientEventModel):
    type: Literal["request_game_state"]
    player_id: PlayerId | None = Field(default=None, alias="playerId")


type ReactionKey = Literal["laugh", "shock", "art", "mind-blown", "think"]


class HoldResultsEvent(ClientEventModel):
    """The host keeps the round results up until Next or the hold's cap."""

    type: Literal["hold_results"]


class AdvanceRoundEvent(ClientEventModel):
    """The host starts the next round now instead of at the results deadline."""

    type: Literal["advance_round"]


class ReactionSendEvent(ClientEventModel):
    type: Literal["reaction_send"]
    drawing_id: PlayerId = Field(alias="drawingId")  # owner of the drawing being reacted to
    reaction_key: ReactionKey = Field(alias="reactionKey")


ClientEvent = Annotated[
    JoinEvent
    | StartGameEvent
    | PlayerReadyEvent
    | SubmitGuessEvent
    | RestartGameEvent
    | HeartbeatEvent
    | LeaveEvent
    | WatchEvent
    | SettingsUpdateEvent
    | DefaultLocaleUpdateEvent
    | DrawStrokeEvent
    | DrawStrokePartialEvent
    | DrawpadClearEvent
    | PadVisibilityEvent
    | PrivacyChangedEvent
    | InitiateKickEvent
    | CastKickVoteEvent
    | RequestGameStateEvent
    | HoldResultsEvent
    | AdvanceRoundEvent
    | ReactionSendEvent,
    Field(discriminator="type"),
]

CLIENT_EVENT_ADAPTER = TypeAdapter(ClientEvent)


def parse_client_event(payload: object) -> ClientEventModel:
    """Validate a JSON websocket payload as a known client event."""
    if isinstance(payload, str):
        payload = json.loads(payload)
    if not isinstance(payload, dict):
        msg = "WebSocket payload must be a JSON object."
        raise TypeError(msg)
    return CLIENT_EVENT_ADAPTER.validate_python(payload)


class ServerEventModel(BaseModel):
    """Base model for server websocket events."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    # Each event narrows `type` to its own Literal. The checker sees a read-only property,
    # which a subclass may narrow; pydantic sees the field, so `type` stays first in the schemas.
    if TYPE_CHECKING:

        @property
        def type(self) -> str:
            """The event's discriminator, such as "join"."""
            ...
    else:
        type: str  # noqa: A001 - the wire field is named `type`


class ServerPlayerEventModel(ServerEventModel):
    """Server event with a required player id."""

    player_id: str = Field(alias="playerId")


class ServerTargetPlayerEventModel(ServerEventModel):
    """Server event with a required target player id."""

    target_player_id: str = Field(alias="targetPlayerId")


class PlayerSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    id: str
    name: str
    score: int = 0
    color: str
    connected: bool = True


class RevealText(BaseModel):
    """A prompt item or a guess, and whether a guess and an item matched each other."""

    model_config = ConfigDict(extra="forbid")

    text: str
    matched: bool = False


class DrawingReveal(BaseModel):
    """What one drawing was meant to show and what its guesser typed.

    Sent only once guessing for its round is over: before that, the prompt is the
    drawer's secret and the guesses are the guesser's.
    """

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    player_id: str = Field(alias="playerId")
    # The drawer's name and avatar colour, also once they left the room.
    name: str
    color: str
    # The drawer's card, in the drawer's language.
    category: str = ""
    items: list[RevealText] = Field(default_factory=list)
    guesser_id: str | None = Field(default=None, alias="guesserId")
    guesses: list[RevealText] = Field(default_factory=list)


class GalleryDrawingPayload(DrawingReveal):
    """One completed drawing retained for the end-of-game gallery, with its reveal."""

    round: int
    drawing: str


class CrowdFavorite(BaseModel):
    """A drawing that drew the most reactions over the whole game."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    player_id: str = Field(alias="playerId")
    round: int
    # Reactions counted for the award: one per sender per reaction key, never the drawer's own.
    reactions: int


class ResultsTimerServerEvent(ServerEventModel):
    """When the round results end: the server moves on at startTime + seconds."""

    type: Literal["results_timer"] = "results_timer"
    # Server wall clock (epoch ms) when this countdown started.
    start_time: int = Field(alias="startTime")
    seconds: int
    # The host is holding the wall: the countdown is the hold's cap, and Next ends it sooner.
    held: bool = False


class RoomStateEvent(ServerEventModel):
    type: Literal["room_state"] = "room_state"
    players: list[PlayerSnapshot]
    host_id: str | None = Field(default=None, alias="hostId")
    game_phase: GamePhase = Field(alias="gamePhase")
    difficulty: Difficulty
    current_round: int = Field(default=0, alias="currentRound")
    max_rounds: int = Field(alias="maxRounds")
    round_start_time: int | None = Field(default=None, alias="roundStartTime")
    guessing_start_time: int | None = Field(default=None, alias="guessingStartTime")
    drawing_time_limit: PositiveRoundLengthSeconds | None = Field(default=None, alias="drawingTimeLimit")
    guessing_time_limit: PositiveRoundLengthSeconds | None = Field(default=None, alias="guessingTimeLimit")
    # Server wall clock (epoch ms) when this snapshot was built: clients offset
    # their own clock by it so round timers do not depend on client clock skew.
    server_time: int | None = Field(default=None, alias="serverTime")
    guess_targets: dict[str, str] = Field(default_factory=dict, alias="guessTargets")
    drawings: dict[str, str] = Field(default_factory=dict)
    drawing_history: list[GalleryDrawingPayload] = Field(default_factory=list, alias="drawingHistory")
    # The shared lobby drawpad's strokes so far, so a late joiner or reconnect sees
    # the collective doodle rather than a blank canvas until the next stroke.
    lobby_strokes: list[DrawStrokePayload] = Field(default_factory=list, alias="lobbyStrokes")
    # The requesting player's own card, so a mid-round reconnect can restore the
    # prompt without relying on client-side persistence. None outside a round or
    # for connections that have not joined yet.
    card: PlayerCardPayload | None = None
    # The last round_complete, while the room shows round results, so a reconnect
    # restores the results screen. None in every other phase.
    round_complete: RoundCompleteServerEvent | None = Field(default=None, alias="roundComplete")
    # The game's crowd favorites, while the room shows final results; empty in every other phase.
    crowd_favorites: list[CrowdFavorite] = Field(default_factory=list, alias="crowdFavorites")
    # The round results countdown, while the room shows round results. None in every other phase.
    results_timer: ResultsTimerServerEvent | None = Field(default=None, alias="resultsTimer")
    ready_count: int = Field(default=0, alias="readyCount")
    total_players: int = Field(default=0, alias="totalPlayers")
    pad_visibility: bool = Field(alias="padVisibility")
    is_private: bool = Field(alias="isPrivate")
    default_locale: LanguageCode = Field(alias="defaultLocale")
    protocol_version: int = Field(alias="protocolVersion")


class PlayerJoinedEvent(ServerPlayerEventModel):
    type: Literal["player_joined"] = "player_joined"
    name: str
    players: list[PlayerSnapshot]
    is_host: bool = Field(alias="isHost")


class HostRestoredEvent(ServerEventModel):
    type: Literal["host_restored"] = "host_restored"
    message: str


class RecoverableErrorEvent(ServerEventModel):
    """Recoverable in-band protocol error for an accepted websocket."""

    error: str
    message: str | None = None


class ProtocolErrorEvent(RecoverableErrorEvent):
    type: Literal["protocol_error"] = "protocol_error"


class PermissionErrorEvent(RecoverableErrorEvent):
    type: Literal["permission_error"] = "permission_error"


class PlayerReadyErrorEvent(RecoverableErrorEvent):
    type: Literal["player_ready_error"] = "player_ready_error"


class SubmitGuessErrorEvent(RecoverableErrorEvent):
    type: Literal["submit_guess_error"] = "submit_guess_error"


class JoinErrorEvent(RecoverableErrorEvent):
    type: Literal["join_error"] = "join_error"


class KickErrorEvent(RecoverableErrorEvent):
    type: Literal["kick_error"] = "kick_error"


class StartRoundServerEvent(ServerEventModel):
    type: Literal["start_round"] = "start_round"
    round: int | None = None
    cards: dict[str, PlayerCardPayload]
    round_start_time: int = Field(alias="roundStartTime")


class ReadyStatusEvent(ServerEventModel):
    type: Literal["ready_status"] = "ready_status"
    ready_count: int = Field(alias="readyCount")
    total_players: int = Field(alias="totalPlayers")


class HostChangedEvent(ServerEventModel):
    type: Literal["host_changed"] = "host_changed"
    new_host_id: str = Field(alias="newHostId")


class DefaultLocaleUpdateServerEvent(ServerEventModel):
    type: Literal["default_locale_update"] = "default_locale_update"
    locale: LanguageCode


class PlayerLeftEvent(ServerPlayerEventModel):
    type: Literal["player_left"] = "player_left"


class PlayerPresenceEvent(ServerPlayerEventModel):
    """A player's connection status changed (disconnected/reconnecting or back)."""

    type: Literal["player_presence"] = "player_presence"
    connected: bool


class KickVoteStartedEvent(ServerTargetPlayerEventModel):
    type: Literal["kick_vote_started"] = "kick_vote_started"
    target_player_name: str = Field(alias="targetPlayerName")
    initiator_id: str = Field(alias="initiatorId")
    required_votes: int = Field(alias="requiredVotes")
    current_votes: int = Field(alias="currentVotes")
    expires_at: float = Field(alias="expiresAt")


class KickVoteUpdatedEvent(ServerTargetPlayerEventModel):
    type: Literal["kick_vote_updated"] = "kick_vote_updated"
    current_votes: int = Field(alias="currentVotes")
    required_votes: int = Field(alias="requiredVotes")


class KickVoteExpiredEvent(ServerTargetPlayerEventModel):
    type: Literal["kick_vote_expired"] = "kick_vote_expired"


class PlayerKickedEvent(ServerPlayerEventModel):
    type: Literal["player_kicked"] = "player_kicked"
    player_name: str = Field(alias="playerName")
    reason: str


class RoundResultItem(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    player_id: str = Field(alias="playerId")
    target_player_id: str = Field(alias="targetPlayerId")
    correct_guesses: int = Field(alias="correctGuesses")
    total_items: int = Field(alias="totalItems")
    points_earned: int = Field(alias="pointsEarned")


class RoundHighlight(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    player_id: str = Field(alias="playerId")
    # The same name and colour the end-of-game gallery gives this player, also once they left.
    name: str
    color: str
    # Non-localized data fragment (e.g. ratio "5/6" or the offending guess text);
    # the display label is supplied by i18n on the client.
    detail: str = ""


class RoundHighlights(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    best_guesser: RoundHighlight | None = Field(default=None, alias="bestGuesser")
    speed_demon: RoundHighlight | None = Field(default=None, alias="speedDemon")
    wildest_miss: RoundHighlight | None = Field(default=None, alias="wildestMiss")


# Why a game ended before its last round: fewer than two players were left to play on.
type GameEndReason = Literal["not_enough_players"]


class RoundCompleteServerEvent(ServerEventModel):
    type: Literal["round_complete"] = "round_complete"
    results: list[RoundResultItem]
    scores: dict[str, int]
    highlights: RoundHighlights | None = None
    # One entry per card dealt this round, drawn or not.
    reveal: list[DrawingReveal] = Field(default_factory=list)


class GameCompleteServerEvent(ServerEventModel):
    type: Literal["game_complete"] = "game_complete"
    final_scores: dict[str, int] = Field(alias="finalScores")
    winner: str
    # Set when the game ended before its last round; absent when every round was played.
    reason: GameEndReason | None = None
    # Every drawing tied for the most reactions; empty when nobody reacted.
    crowd_favorites: list[CrowdFavorite] = Field(default_factory=list, alias="crowdFavorites")


class StrokeFragment(BaseModel):
    """One player's doodle fragment inside a ``draw_stroke_batch``."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    player_id: str = Field(alias="playerId")
    stroke: StrokeDelta
    stroke_start: bool = Field(alias="strokeStart")


class DrawStrokeBatchServerEvent(ServerEventModel):
    """The lobby doodle fragments a room received during one tick, in arrival order."""

    type: Literal["draw_stroke_batch"] = "draw_stroke_batch"
    fragments: list[StrokeFragment]


class ReactionReceivedServerEvent(ServerEventModel):
    type: Literal["reaction_received"] = "reaction_received"
    drawing_id: str = Field(alias="drawingId")
    reaction_key: ReactionKey = Field(alias="reactionKey")
    sender_id: str = Field(alias="senderId")


RelayedClientEvent = Annotated[
    StartGameEvent
    | StartGuessingEvent
    | RestartGameEvent
    | SettingsUpdateEvent
    | DrawStrokeEvent
    | DrawpadClearEvent
    | PadVisibilityEvent
    | PrivacyChangedEvent,
    Field(discriminator="type"),
]

ServerErrorEvent = Annotated[
    ProtocolErrorEvent
    | PermissionErrorEvent
    | PlayerReadyErrorEvent
    | SubmitGuessErrorEvent
    | JoinErrorEvent
    | KickErrorEvent,
    Field(discriminator="type"),
]

ServerEvent = Annotated[
    RoomStateEvent
    | PlayerJoinedEvent
    | HostRestoredEvent
    | ServerErrorEvent
    | StartRoundServerEvent
    | ReadyStatusEvent
    | HostChangedEvent
    | DefaultLocaleUpdateServerEvent
    | PlayerLeftEvent
    | PlayerPresenceEvent
    | KickVoteStartedEvent
    | KickVoteUpdatedEvent
    | KickVoteExpiredEvent
    | PlayerKickedEvent
    | RoundCompleteServerEvent
    | GameCompleteServerEvent
    | ReactionReceivedServerEvent
    | ResultsTimerServerEvent
    | DrawStrokeBatchServerEvent
    | RelayedClientEvent,
    Field(discriminator="type"),
]

SERVER_EVENT_ADAPTER = TypeAdapter(ServerEvent)

type ErrorEventType = Literal[
    "protocol_error",
    "permission_error",
    "player_ready_error",
    "submit_guess_error",
    "join_error",
    "kick_error",
]

ERROR_EVENT_MODELS: dict[ErrorEventType, type[ServerErrorEvent]] = {
    "protocol_error": ProtocolErrorEvent,
    "permission_error": PermissionErrorEvent,
    "player_ready_error": PlayerReadyErrorEvent,
    "submit_guess_error": SubmitGuessErrorEvent,
    "join_error": JoinErrorEvent,
    "kick_error": KickErrorEvent,
}


def make_error_event(event_type: ErrorEventType, *, error: str, message: str | None = None) -> ServerErrorEvent:
    """Build a concrete recoverable server error event for one error type."""
    return ERROR_EVENT_MODELS[event_type](error=error, message=message)


def encode_ws_message(message: WebSocketMessage) -> str:
    """Serialize a websocket message to compact JSON text, in one step through pydantic's serializer."""
    return message.model_dump_json(by_alias=True, exclude_none=True)


async def send_ws_message(websocket: WebSocket, message: WebSocketMessage) -> None:
    """Send a websocket message as JSON."""
    await websocket.send_text(encode_ws_message(message))
