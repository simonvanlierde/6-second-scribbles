"""Round state and scoring helpers for game rooms."""

from __future__ import annotations

import logging
import random
import time
from typing import TYPE_CHECKING

from fastapi import HTTPException

from app.categories import service as category_service
from app.core.types import GamePhase
from app.rooms.protocol import (
    CrowdFavorite,
    DrawingReveal,
    GameCompleteServerEvent,
    ReadyStatusEvent,
    RevealText,
    RoundCompleteServerEvent,
    RoundHighlight,
    RoundHighlights,
    RoundResultItem,
    StartGuessingEvent,
)
from app.rooms.state import GuessSubmissionState, PlayerPromptAssignmentState
from app.scoring import GuessTarget, guess_matcher, normalize_text

if TYPE_CHECKING:
    from collections.abc import Callable

    from sqlalchemy.ext.asyncio import AsyncSession

    from app.core.types import Difficulty
    from app.rooms.manager import GameRoom
    from app.rooms.protocol import GameEndReason, ReactionKey

logger = logging.getLogger(__name__)

POINTS_PER_CORRECT_GUESS = 10
SCORING_TIMEOUT_BUFFER_SECONDS = 3
# Each player guesses someone else's drawing, so a game needs two to go on.
MIN_PLAYERS = 2
# Phase lengths when start_game leaves them out; the lobby's defaults
# (GAME_SETTINGS in frontend/src/config/gameConfig.ts, checked by tests/unit/test_room_defaults.py).
DEFAULT_DRAWING_SECONDS = 60
DEFAULT_GUESSING_SECONDS = 60


def configure_game(
    room: GameRoom,
    *,
    drawing_time_limit: int | None,
    guessing_time_limit: int | None,
    difficulty: Difficulty | None,
    max_rounds: int | None,
) -> None:
    """Initialize a new game from the lobby state."""
    room.metadata.drawing_time_limit = drawing_time_limit or DEFAULT_DRAWING_SECONDS
    room.metadata.guessing_time_limit = guessing_time_limit or DEFAULT_GUESSING_SECONDS
    room.metadata.difficulty = difficulty or room.metadata.difficulty
    room.metadata.max_rounds = max_rounds or 5
    reset_game(room)


def start_round(
    room: GameRoom,
    *,
    round_number: int | None,
    cards: dict[str, PlayerPromptAssignmentState] | None,
) -> int:
    """Transition the room into a new drawing round and return the start timestamp."""
    room.scheduler.cancel_round_tasks()
    round_start_time = int(time.time() * 1000)
    room.metadata.reset_round(cards=cards)
    room.metadata.round_start_time = round_start_time
    room.metadata.game_phase = GamePhase.DRAWING
    room.metadata.current_round = round_number or (room.metadata.current_round + 1)
    room.round_drawings.clear()
    room.departed_players.clear()
    room.clear_lobby_strokes()
    return round_start_time


def start_guessing(room: GameRoom) -> int:
    """Transition into the guessing phase and return the scoring timeout.

    Idempotent: if the room is already guessing (e.g. the fallback scheduler
    fires after an early all-ready transition), do not re-assign guess targets
    or reset counters — doing so would invalidate in-flight submissions.
    """
    if room.metadata.game_phase == GamePhase.GUESSING:
        return room.metadata.guessing_time_limit or DEFAULT_GUESSING_SECONDS
    # Only connected players take part in guessing; a disconnected player should
    # not be assigned a (possibly blank) drawing to guess, nor be expected to submit.
    room.metadata.start_guessing(
        assign_guess_targets([player_id for player_id, player in room.players.items() if player.connected]),
        started_at=int(time.time() * 1000),
    )
    return room.metadata.guessing_time_limit or DEFAULT_GUESSING_SECONDS


def expected_guessers(room: GameRoom) -> list[str]:
    """Connected players who have a target this round (i.e. are expected to submit)."""
    return [
        player_id
        for player_id, player in room.players.items()
        if player.connected and player_id in room.metadata.guess_targets
    ]


def all_expected_guesses_submitted(room: GameRoom) -> bool:
    """Whether every currently-connected player with a target has submitted.

    Computed live from current membership rather than a mutable counter, so it
    stays correct across mid-guessing disconnects and reconnects.
    """
    expected = expected_guessers(room)
    return bool(expected) and all(player_id in room.metadata.submitted_players for player_id in expected)


def has_enough_players(room: GameRoom) -> bool:
    """Whether enough players are connected to play a round."""
    return sum(player.connected for player in room.players.values()) >= MIN_PLAYERS


def all_connected_players_ready(room: GameRoom) -> bool:
    """Whether every connected player has marked ready (and at least one is connected).

    Used for the early drawing->guessing transition; computed over connected
    players so a mid-drawing disconnect does not stall the room.
    """
    connected = [player_id for player_id, player in room.players.items() if player.connected]
    return bool(connected) and all(player_id in room.metadata.ready_players for player_id in connected)


def guessing_event_payload(room: GameRoom) -> StartGuessingEvent:
    """Build the start-guessing broadcast event from current metadata."""
    return StartGuessingEvent(
        type="start_guessing",
        guessingStartTime=room.metadata.guessing_start_time,
        guessTargets=dict(room.metadata.guess_targets),
    )


def reset_game(room: GameRoom) -> None:
    """Reset mutable game state back to the lobby."""
    room.scheduler.cancel_round_tasks()
    room.metadata.reset_game(room.players)
    room.round_drawings.clear()
    room.departed_players.clear()
    room.drawing_history.clear()
    room.reaction_tally.clear()
    room.clear_lobby_strokes()


def mark_player_ready(room: GameRoom, player_id: str) -> ReadyStatusEvent:
    """Record that a player is ready and return the shared ready-status payload."""
    room.metadata.mark_ready(player_id)
    return ReadyStatusEvent(
        readyCount=len(room.metadata.ready_players),
        totalPlayers=len(room.players),
    )


def record_guess_submission(room: GameRoom, *, player_id: str, target_player_id: str, guesses: list[str]) -> bool:
    """Store a guess submission and report whether scoring should begin immediately."""
    metadata = room.metadata
    if metadata.game_phase != GamePhase.GUESSING or metadata.guessing_start_time is None:
        return False
    if time.time() * 1000 >= metadata.guessing_start_time + 1000 * (
        (metadata.guessing_time_limit or DEFAULT_GUESSING_SECONDS) + SCORING_TIMEOUT_BUFFER_SECONDS
    ):
        return False
    if player_id in room.metadata.submitted_players:
        # Ignore duplicate submissions: score_round credits points per stored
        # submission, so appending a second one would double the guesser's (and
        # drawer's) points for a single correct round.
        logger.info("[GameRoom %s] Ignoring duplicate guess submission from %s", room.room_id, player_id)
        return all_expected_guesses_submitted(room)

    assigned_target = room.metadata.guess_targets.get(player_id)
    if assigned_target != target_player_id:
        logger.warning(
            "[GameRoom %s] Player %s submitted guesses for unexpected target %s (assigned: %s)",
            room.room_id,
            player_id,
            target_player_id,
            assigned_target,
        )
        return False

    submission = GuessSubmissionState(
        player_id=player_id,
        target_player_id=target_player_id,
        guesses=guesses,
        submitted_at=int(time.time() * 1000),
    )
    room.metadata.record_guess(submission)
    logger.info(
        "[Server] Guess submitted by %s: %s/%s connected players submitted",
        player_id,
        len(room.metadata.submitted_players),
        len(expected_guessers(room)),
    )
    return all_expected_guesses_submitted(room)


def assign_guess_targets(player_ids: list[str]) -> dict[str, str]:
    """Assign each player exactly one other player's drawing to guess.

    Uses circular rotation on a shuffled list: player[i] guesses player[(i+1) % n].
    With 2+ players this guarantees no self-assignments.
    """
    if len(player_ids) < 2:
        return {}

    shuffled = player_ids[:]
    random.shuffle(shuffled)
    return {player_id: shuffled[(i + 1) % len(shuffled)] for i, player_id in enumerate(shuffled)}


def _best_guesser_highlight(
    results: list[RoundResultItem], name_of: Callable[[str], str], color_of: Callable[[str], str]
) -> RoundHighlight | None:
    """Pick the player with the highest correct/total ratio (needs ≥1 correct guess)."""
    best: RoundResultItem | None = None
    best_ratio = 0.0
    for item in results:
        if item.total_items <= 0 or item.correct_guesses <= 0:
            continue
        ratio = item.correct_guesses / item.total_items
        better_ratio = best is None or ratio > best_ratio
        tie_break = best is not None and ratio == best_ratio and item.correct_guesses > best.correct_guesses
        if better_ratio or tie_break:
            best = item
            best_ratio = ratio
    if best is None:
        return None
    return RoundHighlight(
        playerId=best.player_id,
        name=name_of(best.player_id),
        color=color_of(best.player_id),
        detail=f"{best.correct_guesses}/{best.total_items}",
    )


def _speed_demon_highlight(
    submissions: list[GuessSubmissionState], name_of: Callable[[str], str], color_of: Callable[[str], str]
) -> RoundHighlight | None:
    """Pick the first player to submit a non-empty guess set."""
    candidates = [s for s in submissions if s.submitted_at > 0 and any(g.strip() for g in s.guesses)]
    if not candidates:
        return None
    fastest = min(candidates, key=lambda s: s.submitted_at)
    return RoundHighlight(
        playerId=fastest.player_id, name=name_of(fastest.player_id), color=color_of(fastest.player_id), detail=""
    )


def _wildest_miss_highlight(
    miss_candidates: list[tuple[str, str, float]], name_of: Callable[[str], str], color_of: Callable[[str], str]
) -> RoundHighlight | None:
    """Pick the guess furthest (string-distance) from any target item."""
    if not miss_candidates:
        return None
    player_id, guess, _distance = max(miss_candidates, key=lambda c: c[2])
    return RoundHighlight(playerId=player_id, name=name_of(player_id), color=color_of(player_id), detail=guess)


def compute_highlights(
    results: list[RoundResultItem],
    submissions: list[GuessSubmissionState],
    miss_candidates: list[tuple[str, str, float]],
    name_of: Callable[[str], str],
    color_of: Callable[[str], str],
) -> RoundHighlights | None:
    """Build the per-round highlights; returns None for empty/degenerate rounds.

    ``miss_candidates`` is a list of ``(player_id, guess, distance)`` for guesses that
    matched no target, where distance is ``100 - nearest_similarity``. ``name_of`` and
    ``color_of`` give a player's name and avatar colour, also for one who left before scoring.
    """
    if not submissions:
        return None
    highlights = RoundHighlights(
        bestGuesser=_best_guesser_highlight(results, name_of, color_of),
        speedDemon=_speed_demon_highlight(submissions, name_of, color_of),
        wildestMiss=_wildest_miss_highlight(miss_candidates, name_of, color_of),
    )
    if highlights.best_guesser is None and highlights.speed_demon is None and highlights.wildest_miss is None:
        return None
    return highlights


def _collect_miss_candidates(
    *,
    player_id: str,
    guesses: list[str],
    matched: dict[int, int],
    targets: list[GuessTarget],
    miss_candidates: list[tuple[str, str, float]],
    locale: str | None,
) -> None:
    """Append (player_id, guess, distance) for each guess that matched no target."""
    for index, guess in enumerate(guesses):
        if index in matched or not normalize_text(guess):
            continue
        nearest = max((guess_matcher.fuzzy_match(guess, t.label, locale)[1] for t in targets), default=0.0)
        miss_candidates.append((player_id, guess, 100.0 - nearest))


def build_reveal(room: GameRoom, matches: dict[str, dict[int, int]]) -> list[DrawingReveal]:
    """Pair each card dealt this round with the guesses made about its drawing.

    ``matches`` maps a guesser to the guess indexes that scored and the item each one
    matched; a guesser left out scored nothing.
    """
    submissions = {s.target_player_id: s for s in room.metadata.guess_submissions}
    guessers = {target: guesser for guesser, target in room.metadata.guess_targets.items()}
    reveal: list[DrawingReveal] = []
    for drawer_id, card in room.metadata.player_assignments.items():
        submission = submissions.get(drawer_id)
        matched = matches.get(submission.player_id, {}) if submission else {}
        found = set(matched.values())
        reveal.append(
            DrawingReveal(
                playerId=drawer_id,
                name=room.player_name(drawer_id),
                color=room.player_color(drawer_id),
                category=card.category,
                items=[
                    RevealText(text=item, matched=index < len(card.item_ids) and card.item_ids[index] in found)
                    for index, item in enumerate(card.items)
                ],
                guesserId=submission.player_id if submission else guessers.get(drawer_id),
                guesses=[
                    RevealText(text=guess, matched=index in matched)
                    for index, guess in enumerate(submission.guesses if submission else [])
                    if guess.strip()
                ],
            ),
        )
    return reveal


async def score_round(room: GameRoom, db: AsyncSession) -> RoundCompleteServerEvent:
    """Score the current round and update cumulative room scores."""
    results: list[RoundResultItem] = []
    round_points: dict[str, int] = dict.fromkeys(room.players, 0)
    miss_candidates: list[tuple[str, str, float]] = []
    matches: dict[str, dict[int, int]] = {}

    for submission in room.metadata.guess_submissions:
        player_id = submission.player_id
        target_player_id = submission.target_player_id
        guesses = submission.guesses

        target_assignment = room.metadata.player_assignments.get(target_player_id)
        if not target_assignment or target_assignment.category_id is None:
            logger.warning(
                "[GameRoom %s] No prompt assignment found for player %s, skipping", room.room_id, target_player_id
            )
            continue

        locale = room.get_player_locale(player_id)
        try:
            scoring_targets = await category_service.get_localized_scoring_targets(
                db,
                category_id=target_assignment.category_id,
                prompt_ids=target_assignment.item_ids,
                preferred_locale=locale,
                fallback_locale=room.metadata.default_locale,
            )
            targets = scoring_targets.targets
            # Match with the rules of the targets' language, which can be the room's.
            locale = scoring_targets.locale
        except HTTPException as exc:
            # A reseed can delete the round's category mid-round; those guesses score 0.
            logger.warning(
                "[GameRoom %s] No scoring targets for category %s (%s), scoring as 0",
                room.room_id,
                target_assignment.category_id,
                exc.detail,
            )
            targets = []
        matched = guess_matcher.score_guesses_against_targets(guesses, targets, locale)
        matches[player_id] = matched
        correct_count = len(matched)
        points_earned = correct_count * POINTS_PER_CORRECT_GUESS

        _collect_miss_candidates(
            player_id=player_id,
            guesses=guesses,
            matched=matched,
            targets=targets,
            miss_candidates=miss_candidates,
            locale=locale,
        )

        if player_id in round_points:
            round_points[player_id] += points_earned
        if target_player_id in round_points:
            round_points[target_player_id] += points_earned

        results.append(
            RoundResultItem(
                playerId=player_id,
                targetPlayerId=target_player_id,
                correctGuesses=correct_count,
                totalItems=len(targets),
                pointsEarned=points_earned,
            ),
        )

    room.metadata.add_round_points(round_points)

    room.metadata.game_phase = GamePhase.ROUND_RESULTS
    return RoundCompleteServerEvent(
        results=results,
        scores=dict(room.metadata.player_scores),
        highlights=compute_highlights(
            results, room.metadata.guess_submissions, miss_candidates, room.player_name, room.player_color
        ),
        reveal=build_reveal(room, matches),
    )


def no_points_round_event(room: GameRoom) -> RoundCompleteServerEvent:
    """End the round without new points, for when scoring itself failed."""
    room.metadata.game_phase = GamePhase.ROUND_RESULTS
    return RoundCompleteServerEvent(results=[], scores=dict(room.metadata.player_scores), reveal=build_reveal(room, {}))


def game_complete_event(room: GameRoom, *, reason: GameEndReason | None = None) -> GameCompleteServerEvent:
    """Build the final game-complete event and update the room phase."""
    # Highest score wins; ties break deterministically by seat order (earliest
    # seat first) so the winner is stable rather than dependent on dict ordering.
    scores = room.metadata.player_scores
    seats = room.metadata.player_seats
    winner_id = max(scores, key=lambda pid: (scores[pid], -seats.get(pid, len(seats)))) if scores else ""
    room.metadata.game_phase = GamePhase.FINAL_RESULTS
    return GameCompleteServerEvent(
        finalScores=dict(room.metadata.player_scores),
        winner=winner_id,
        reason=reason,
        crowdFavorites=crowd_favorites(room),
    )


def record_reaction(room: GameRoom, *, sender_id: str, drawing_id: str, key: ReactionKey) -> None:
    """Count a reaction towards the crowd-favorite award.

    Only reactions on the round-results wall count, to a drawing made this round,
    from someone other than its drawer, and once per sender per key: tapping the
    same reaction again or reconnecting adds nothing.
    """
    if (
        room.metadata.game_phase != GamePhase.ROUND_RESULTS
        or sender_id == drawing_id
        or drawing_id not in room.round_drawings
    ):
        return
    room.reaction_tally.setdefault((room.metadata.current_round, drawing_id), set()).add((sender_id, key))


def crowd_favorites(room: GameRoom) -> list[CrowdFavorite]:
    """Every drawing tied for the most counted reactions, in round then seat order; none if nobody reacted.

    Drawings rank by how many people reacted first, then by counted reactions, so one
    player tapping every reaction key cannot outvote several people who laughed once.
    """

    def rank(pairs: set[tuple[str, ReactionKey]]) -> tuple[int, int]:
        return len({sender for sender, _ in pairs}), len(pairs)

    top = max((rank(pairs) for pairs in room.reaction_tally.values()), default=(0, 0))
    if top == (0, 0):
        return []
    seats = room.metadata.player_seats
    return [
        CrowdFavorite(playerId=player_id, round=round_number, reactions=len(pairs))
        for (round_number, player_id), pairs in sorted(
            room.reaction_tally.items(), key=lambda item: (item[0][0], seats.get(item[0][1], len(seats)))
        )
        if rank(pairs) == top
    ]
