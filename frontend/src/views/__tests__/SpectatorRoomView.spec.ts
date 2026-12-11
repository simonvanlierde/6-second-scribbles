import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import SpectatorRoomView from "@/views/SpectatorRoomView.svelte";

const connectMock = vi.fn();
const disconnectMock = vi.fn();
const resetMock = vi.fn();
const routerPushMock = vi.fn();

vi.mock("@/composables/useGameConnection.svelte", () => ({
  useGameConnection: () => ({
    connect: connectMock,
    disconnect: disconnectMock,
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
  reset: vi.fn(),
  setSpectatorMode: vi.fn(),
  setLocalPlayer: vi.fn(),
}));
vi.mock("@/stores/game.svelte", () => ({ useGameStore: () => store }));

beforeEach(() => {
  vi.clearAllMocks();
  store.reset = resetMock;
  store.gamePhase = "drawing";
  store.hydrated = true;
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

    expect(store.setSpectatorMode).toHaveBeenCalledWith(false);
    expect(store.setLocalPlayer).toHaveBeenCalledWith("p9", "Ann");
    expect(store.hydrated).toBe(false);
    expect(connectMock).toHaveBeenCalledWith("ROOM1");
  });
});
