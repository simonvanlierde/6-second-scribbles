import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import SpectatorRoomView from "@/views/SpectatorRoomView.svelte";

const connectMock = vi.fn();
const sendMock = vi.fn();
const disconnectMock = vi.fn();
const resetMock = vi.fn();
const routerPushMock = vi.fn();

vi.mock("@/composables/useGameConnection.svelte", () => ({
  useGameConnection: () => ({
    connect: connectMock,
    disconnect: disconnectMock,
    send: sendMock,
  }),
}));

vi.mock("@/router", () => ({
  useRouter: () => ({ push: routerPushMock }),
}));

vi.mock("@/shared/playerIdentity", () => ({ getOrCreatePlayerId: () => "p9" }));

const store = vi.hoisted(() => ({
  roomCode: "ROOM1",
  gamePhase: "drawing",
  localPlayerName: "Ann",
  hydrated: true,
  playersList: [
    {
      id: "p1",
      name: "Alice",
      score: 12,
      drawing: "data:image/png;base64,abc",
    },
    { id: "p2", name: "Bob", score: 9 },
  ],
  readyCount: 1,
  totalPlayers: 2,
  gameEndReason: null as "not_enough_players" | null,
  drawingHistory: [] as { round: number; playerId: string; name: string; color: string; drawing: string }[],
  crowdFavorites: [] as { playerId: string; round: number; reactions: number }[],
  lastReveal: [],
  getFinalScores: () => [
    { playerId: "p1", playerName: "Alice", score: 12, color: "#ffb4a2" },
    { playerId: "p2", playerName: "Bob", score: 9, color: "#b5e6b5" },
  ],
  reset: vi.fn(),
  isSpectatorMode: true,
  setLocalPlayer: vi.fn(),
}));
vi.mock("@/stores/game.svelte", () => ({ useGameStore: () => store }));

beforeEach(() => {
  vi.clearAllMocks();
  store.reset = resetMock;
  store.gamePhase = "drawing";
  store.hydrated = true;
  store.isSpectatorMode = true;
  store.drawingHistory = [];
  store.crowdFavorites = [];
  store.gameEndReason = null;
});

describe("SpectatorRoomView", () => {
  it("leaves immediately without a confirmation dialog", async () => {
    const wrapper = render(SpectatorRoomView);

    expect(Boolean(wrapper.container.querySelector("dialog"))).toBe(false);

    await fireEvent.click(wrapper.container.querySelector("button.leave-btn")!);

    expect(disconnectMock).toHaveBeenCalledTimes(1);
    expect(resetMock).toHaveBeenCalledTimes(1);
    expect(routerPushMock).toHaveBeenCalledWith({ name: "home" });
  });

  it.each(["drawing", "guessing"])("offers no Join while the room is %s", (phase) => {
    store.gamePhase = phase;
    const wrapper = render(SpectatorRoomView);

    expect(wrapper.container.querySelector("button.join-btn")).toBeNull();
  });

  it.each(["round_results", "final_results"])("joins as a player from %s", async (phase) => {
    store.gamePhase = phase;
    const wrapper = render(SpectatorRoomView);

    await fireEvent.click(wrapper.getByRole("button", { name: "Join room" }));

    expect(store.isSpectatorMode).toBe(false);
    expect(store.setLocalPlayer).toHaveBeenCalledWith("p9", "Ann");
    expect(store.hydrated).toBe(false);
    expect(connectMock).toHaveBeenCalledWith("ROOM1");
  });

  it.each(["drawing", "guessing"])("shows how many have finished and the drawings so far while %s", (phase) => {
    store.gamePhase = phase;
    const wrapper = render(SpectatorRoomView);

    expect(wrapper.getByRole("status").textContent).toContain("1 of 2 finished");
    expect(wrapper.getByRole("img", { name: "Alice's drawing" })).toBeTruthy();
    expect(wrapper.container.querySelectorAll("img")).toHaveLength(1);
  });

  it("reveals each submitted drawing at round results and lets the spectator react", async () => {
    store.gamePhase = "round_results";
    const wrapper = render(SpectatorRoomView);

    expect(wrapper.container.querySelectorAll(".thumb__img")).toHaveLength(1);
    const buttons = wrapper.getAllByRole("button", { name: /for alice's drawing/i });
    expect(buttons).toHaveLength(5);

    await fireEvent.click(buttons[0]);

    expect(sendMock).toHaveBeenCalledWith({ type: "reaction_send", drawingId: "p1", reactionKey: "laugh" });
  });

  it("shows the crowd favourite at final results", () => {
    store.gamePhase = "final_results";
    store.drawingHistory = [
      { round: 1, playerId: "p1", name: "Alice", color: "#ffb4a2", drawing: "data:image/png;base64,r1" },
    ];
    store.crowdFavorites = [{ playerId: "p1", round: 1, reactions: 3 }];
    const wrapper = render(SpectatorRoomView);

    const award = wrapper.getByRole("region", { name: "Crowd favourite" });
    expect(award.querySelectorAll(".thumb__img")).toHaveLength(1);
  });

  it.each([
    ["not_enough_players", true],
    [null, false],
  ] as const)("at final results with end reason %s, says why the game ended: %s", (reason, shown) => {
    store.gamePhase = "final_results";
    store.gameEndReason = reason;
    const wrapper = render(SpectatorRoomView);

    expect(wrapper.container.textContent?.includes("Not enough players to keep going")).toBe(shown);
  });

  it("shows the winner, standings and the game's drawings at final results", () => {
    store.gamePhase = "final_results";
    store.drawingHistory = [
      { round: 1, playerId: "p1", name: "Alice", color: "#ffb4a2", drawing: "data:image/png;base64,r1" },
      { round: 2, playerId: "p2", name: "Bob", color: "#b5e6b5", drawing: "data:image/png;base64,r2" },
    ];
    const wrapper = render(SpectatorRoomView);

    expect(wrapper.getByRole("heading", { level: 1 }).textContent).toBe("Game over");
    expect(wrapper.getByRole("heading", { name: "Alice" })).toBeTruthy();
    expect(wrapper.getByRole("heading", { name: "Final standings" })).toBeTruthy();
    expect(wrapper.container.querySelectorAll(".gallery .thumb__img")).toHaveLength(2);
  });

  it.each(["drawing", "guessing", "round_results", "final_results"])(
    "never says the room is between rounds in %s",
    (phase) => {
      store.gamePhase = phase;
      const wrapper = render(SpectatorRoomView);

      expect(wrapper.container.textContent).not.toMatch(/between rounds/i);
    },
  );
});
