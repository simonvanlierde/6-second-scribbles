import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";

const flushPromises = async () => {
  await Promise.resolve();
  await tick();
  await Promise.resolve();
  await tick();
};

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGameStore } from "@/stores/game.svelte";
import RoundResultsView from "@/views/RoundResultsView.svelte";

const leaveRoomMock = vi.fn();
const playMock = vi.fn();
const sendMock = vi.fn();

vi.mock("@/composables/useGameConnection.svelte", () => ({
  useGameConnection: () => ({ send: sendMock }),
}));

vi.mock("@/composables/useLeaveRoom", () => ({
  useLeaveRoom: () => ({ leaveRoom: leaveRoomMock }),
}));

vi.mock("@/composables/useSound.svelte", () => ({
  useSound: () => ({ play: playMock }),
}));

function seedRoundResults() {
  const store = useGameStore();
  store.setPlayers([
    { id: "p1", name: "Alice" },
    { id: "p2", name: "Bob" },
    { id: "p3", name: "Carol", connected: false },
  ]);
  store.localPlayerId = "p2";
  store.currentRound = 2;
  store.maxRounds = 3;
  store.setPlayerDrawing("p1", "data:image/png;base64,AAAA");
  store.onRoundComplete({
    results: [
      {
        playerId: "p2",
        targetPlayerId: "p1",
        correctGuesses: 3,
        totalItems: 5,
        pointsEarned: 6,
      },
    ],
    scores: { p1: 8, p2: 12, p3: 4 },
    highlights: {
      bestGuesser: { playerId: "p2", name: "Bob", color: "var(--avatar-2)", detail: "3/5" },
      speedDemon: null,
      wildestMiss: null,
    },
  });
  return store;
}

describe("RoundResultsView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useGameStore().reset();
    useGameStore().localPlayerId = "";
    leaveRoomMock.mockReset();
    playMock.mockReset();
    sendMock.mockReset();
    seedRoundResults();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders grouped round performance and score standings", () => {
    const wrapper = render(RoundResultsView);

    expect(playMock).toHaveBeenCalledWith("reveal");
    expect(wrapper.container.textContent).toContain("Round 2 results");
    expect(wrapper.container.textContent).toContain("Alice's drawing");
    expect(wrapper.container.textContent).toContain("3/5");
    expect(wrapper.container.textContent).toContain("+6 pts");
    expect(wrapper.container.textContent).toContain("No guesses submitted");

    const standings = Array.from(wrapper.container.querySelectorAll(".standings__row")).map((row) => row.textContent);
    expect(standings[0]).toContain("Bob");
    expect(standings[0]).toContain("12 pts");
    expect(standings[0]).toContain("You");
    expect(standings[2]).toContain("Carol");
  });

  it("names a drawer who left by the server's reveal, not Unknown", () => {
    const store = useGameStore();
    store.lastReveal = [
      {
        playerId: "p1",
        name: "Alice",
        color: "var(--avatar-1)",
        category: "",
        items: [],
        guesserId: "p2",
        guesses: [],
      },
    ];
    store.removePlayer("p1");

    const wrapper = render(RoundResultsView);

    expect(wrapper.container.textContent).toContain("Alice's drawing");
  });

  it("puts the drawings before the highlights and the scores", () => {
    const wrapper = render(RoundResultsView);
    const headings = Array.from(wrapper.container.querySelectorAll("h1, h2"))
      .filter((h) => !h.closest("dialog"))
      .map((h) => `${h.tagName} ${h.textContent}`);

    expect(headings).toEqual([
      "H1 Round 2 results",
      "H2 All drawings",
      "H2 Round highlights",
      "H2 Round performance",
      "H2 Current standings",
    ]);
  });

  it("counts down to the server's deadline, in one place only", async () => {
    const store = useGameStore();
    // A reconnect 3 s into a 15 s countdown.
    store.onResultsTimer({ startTime: store.serverNow() - 3_000, seconds: 15, held: false });
    const wrapper = render(RoundResultsView);
    const timer = () => wrapper.container.querySelector(".game-header__timer")?.textContent?.trim();

    expect(timer()).toBe("12");
    vi.advanceTimersByTime(2_000);
    await flushPromises();
    expect(timer()).toBe("10");
    expect(wrapper.container.querySelector(".round-results__lead")?.textContent).not.toMatch(/\d/);

    store.onResultsTimer({ startTime: store.serverNow(), seconds: 120, held: true });
    await flushPromises();
    expect(timer()).toBe("120");
  });

  it("gives the host Pause and Next, and Next alone once paused", async () => {
    const store = useGameStore();
    store.hostId = "p2";
    store.onResultsTimer({ startTime: store.serverNow(), seconds: 15, held: false });
    const wrapper = render(RoundResultsView);
    const buttons = () => Array.from(wrapper.container.querySelectorAll(".round-results__actions button"));

    expect(buttons().map((b) => b.textContent?.trim())).toEqual(["Pause", "Next round"]);
    await fireEvent.click(buttons()[0]!);
    expect(sendMock).toHaveBeenLastCalledWith({ type: "hold_results" });

    store.onResultsTimer({ startTime: store.serverNow(), seconds: 120, held: true });
    await flushPromises();
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(["Next round"]);
    expect(wrapper.getByRole("status").textContent).toContain("Start the next round when everyone has had a look");
    await fireEvent.click(buttons()[0]!);
    expect(sendMock).toHaveBeenLastCalledWith({ type: "advance_round" });
  });

  it("tells everyone else who paused, and gives them no controls", async () => {
    const store = useGameStore();
    store.hostId = "p1";
    store.onResultsTimer({ startTime: store.serverNow(), seconds: 120, held: true });
    const wrapper = render(RoundResultsView);

    expect(wrapper.container.querySelector(".round-results__actions")).toBeNull();
    expect(wrapper.getByRole("status").textContent).toBe("Paused. Waiting for Alice to start the next round.");
  });

  it("has no Pause or Next after the last round", () => {
    const store = useGameStore();
    store.hostId = "p2";
    store.currentRound = 3;
    store.onResultsTimer({ startTime: store.serverNow(), seconds: 5, held: false });

    expect(render(RoundResultsView).container.querySelector(".round-results__actions")).toBeNull();
  });

  it("leaves immediately when no confirmation is required", async () => {
    const store = useGameStore();
    store.setPlayers([{ id: "p1", name: "Solo" }]);
    store.localPlayerId = "p1";
    store.hostId = "p1";

    const wrapper = render(RoundResultsView);
    await fireEvent.click(wrapper.container.querySelector('[aria-label="Leave"]')!);

    expect(leaveRoomMock).toHaveBeenCalledTimes(1);
  });

  it("says the next round is coming, and after the last round that the final results are", () => {
    const store = useGameStore();
    expect(render(RoundResultsView).container.querySelector(".round-results__lead")?.textContent).toContain(
      "next round starts",
    );

    store.currentRound = 3;
    expect(render(RoundResultsView).container.querySelector(".round-results__lead")?.textContent).toContain(
      "Final results",
    );
  });
});
