"""A round timer cancelled after its sleep ended, but before it resumed, does not fire.

The timers hold no "was I superseded?" check after their sleep. That is safe because
``Task.cancel()`` on a task whose wake-up is already queued still throws CancelledError
into it at that await. These tests pin that: they end the sleep, cancel or replace the
timer the way the room does, and only then let the task resume.
"""

import asyncio
from typing import TYPE_CHECKING
from unittest.mock import AsyncMock

import pytest

from app.core.config import settings
from app.rooms import scheduler as scheduler_module
from app.rooms.manager import GameRoom
from app.rooms.scheduler import RoomTaskScheduler

if TYPE_CHECKING:
    from collections.abc import Callable


class _HeldSleeps:
    """Stand-in for the scheduler's asyncio whose sleeps end only when the test says so."""

    def __init__(self) -> None:
        self.wakers: list[asyncio.Future[None]] = []

    def __getattr__(self, name: str) -> object:
        return getattr(asyncio, name)

    def sleep(self, _delay: float) -> asyncio.Future[None]:
        waker: asyncio.Future[None] = asyncio.get_running_loop().create_future()
        self.wakers.append(waker)
        return waker


async def _settle() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


# (timer, starts it, the room method it fires, supersedes it the way the room does)
CASES: list[tuple[str, Callable[[RoomTaskScheduler], None], str, Callable[[RoomTaskScheduler], object]]] = [
    (
        "guessing, round ends early",
        lambda s: s.schedule_guessing_start(30),
        "enter_guessing",
        RoomTaskScheduler.cancel_guessing_start,
    ),
    (
        "guessing, rescheduled",
        lambda s: s.schedule_guessing_start(30),
        "enter_guessing",
        lambda s: s.schedule_guessing_start(30),
    ),
    (
        "guessing, reset",
        lambda s: s.schedule_guessing_start(30),
        "enter_guessing",
        RoomTaskScheduler.cancel_round_tasks,
    ),
    (
        "next round, host holds",
        lambda s: s.schedule_next_round(10),
        "start_round_with_server_cards",
        RoomTaskScheduler.hold_next_round,
    ),
    (
        "next round, host skips",
        lambda s: s.schedule_next_round(10),
        "start_round_with_server_cards",
        RoomTaskScheduler.advance_next_round,
    ),
    (
        "next round, reset",
        lambda s: s.schedule_next_round(10),
        "start_round_with_server_cards",
        RoomTaskScheduler.cancel_round_tasks,
    ),
    ("restart, player leaves", RoomTaskScheduler.schedule_restart, "restart_game", RoomTaskScheduler.cancel_restart),
    ("restart, rescheduled", RoomTaskScheduler.schedule_restart, "restart_game", RoomTaskScheduler.schedule_restart),
]


@pytest.mark.parametrize(("start", "fires", "supersede"), [c[1:] for c in CASES], ids=[c[0] for c in CASES])
async def test_superseded_timer_does_not_fire_after_its_sleep_ended(
    monkeypatch: pytest.MonkeyPatch,
    start: Callable[[RoomTaskScheduler], None],
    fires: str,
    supersede: Callable[[RoomTaskScheduler], object],
) -> None:
    """Only the replacement fires, however late the old timer's cancel lands."""
    monkeypatch.setattr(settings, "round_results_hold_seconds", 120)
    sleeps = _HeldSleeps()
    monkeypatch.setattr(scheduler_module, "asyncio", sleeps)
    room = GameRoom("SUPERSEDE")
    fired = AsyncMock()
    monkeypatch.setattr(room, fires, fired)
    scheduler = room.scheduler

    start(scheduler)
    await _settle()
    assert len(sleeps.wakers) == 1
    sleeps.wakers[0].set_result(None)  # the old timer's sleep ends; its wake-up is queued
    supersede(scheduler)  # cancel or replace it before it runs again
    await _settle()

    assert fired.await_count == 0
    for waker in sleeps.wakers[1:]:  # the replacement, if any, still fires once
        waker.set_result(None)
    await _settle()
    assert fired.await_count == len(sleeps.wakers) - 1
    await scheduler.shutdown()
