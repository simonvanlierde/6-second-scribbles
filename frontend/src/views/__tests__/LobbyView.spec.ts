import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";

const flushPromises = async () => {
  await Promise.resolve();
  await tick();
  await Promise.resolve();
  await tick();
};

import { beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "@/stores/game.svelte";
import LobbyView from "@/views/LobbyView.svelte";

const sendMock = vi.fn();
const copyMock = vi.fn();
const showNotificationMock = vi.fn();
const leaveRoomMock = vi.fn();

vi.mock("@/composables/useGameConnection.svelte", () => ({
  useGameConnection: () => ({ send: sendMock }),
}));

vi.mock("@/composables/notifications.svelte", () => ({
  useNotifications: () => ({ showNotification: showNotificationMock }),
}));

vi.mock("@/composables/useLeaveRoom", () => ({
  useLeaveRoom: () => ({ leaveRoom: leaveRoomMock }),
}));

vi.mock("@/router", () => ({
  useRoute: () => ({ params: { roomCode: "ABC123" } }),
}));

function seedLobby({ host = true, alone = false } = {}) {
  const store = useGameStore();
  store.setPlayers(
    alone
      ? [{ id: "p1", name: "Host" }]
      : [
          { id: "p1", name: "Host" },
          { id: "p2", name: "Player" },
        ],
  );
  store.localPlayerId = host ? "p1" : "p2";
  store.setHost("p1");
  store.applySettingsUpdate({
    difficulty: "medium",
    rounds: 4,
    drawingTimeLimit: 60,
    guessingTimeLimit: 45,
  });
  return store;
}

function mountLobby() {
  return render(LobbyView);
}

describe("LobbyView", () => {
  beforeEach(() => {
    useGameStore().reset();
    useGameStore().localPlayerId = "";
    sendMock.mockReset();
    copyMock.mockReset();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: copyMock }, configurable: true });
    showNotificationMock.mockReset();
    leaveRoomMock.mockReset();
    Reflect.deleteProperty(navigator, "share");
  });

  it("renders host controls and starts the game", async () => {
    seedLobby();
    const wrapper = mountLobby();

    expect(wrapper.container.textContent).toContain("Players (2)");
    expect(Boolean(wrapper.container.querySelector(".player-list"))).toBe(true);
    expect(Boolean(wrapper.container.querySelector(".settings-panel"))).toBe(true);
    expect(Boolean(wrapper.container.querySelector(".shared-drawpad"))).toBe(true);

    await fireEvent.click(wrapper.container.querySelector(".lobby-main__start")!);

    expect(sendMock).toHaveBeenCalledWith({
      type: "start_game",
      difficulty: "medium",
      rounds: 4,
      drawingTimeLimit: 60,
      guessingTimeLimit: 45,
    });
  });

  it("copies the room code and shows a notification", async () => {
    seedLobby();
    const wrapper = mountLobby();

    await fireEvent.click(wrapper.container.querySelector(".room-code-chip")!);

    expect(copyMock).toHaveBeenCalledWith("ABC123");
    expect(showNotificationMock).toHaveBeenCalledWith("Copied!");
  });

  it("opens the share sheet with the room link where the browser has one", async () => {
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { value: shareMock, configurable: true });
    seedLobby();
    const wrapper = mountLobby();
    const invite = wrapper.container.querySelector<HTMLButtonElement>(".lobby-invite")!;

    expect(invite.textContent).toContain("Share invite");
    await fireEvent.click(invite);
    await flushPromises();

    expect(shareMock).toHaveBeenCalledWith({ url: `${window.location.origin}/rooms/ABC123` });
    expect(copyMock).not.toHaveBeenCalled();
    expect(showNotificationMock).not.toHaveBeenCalled();
  });

  it("stays quiet when the share sheet is dismissed", async () => {
    const shareMock = vi.fn().mockRejectedValue(new DOMException("Share canceled", "AbortError"));
    Object.defineProperty(navigator, "share", { value: shareMock, configurable: true });
    seedLobby();
    const wrapper = mountLobby();

    await fireEvent.click(wrapper.container.querySelector(".lobby-invite")!);
    await flushPromises();

    expect(copyMock).not.toHaveBeenCalled();
    expect(showNotificationMock).not.toHaveBeenCalled();
  });

  it("copies the full room link and announces it without a share sheet", async () => {
    seedLobby();
    const wrapper = mountLobby();
    const invite = wrapper.container.querySelector<HTMLButtonElement>(".lobby-invite")!;

    expect(invite.textContent).toContain("Copy invite link");
    await fireEvent.click(invite);
    await flushPromises();

    expect(copyMock).toHaveBeenCalledWith(`${window.location.origin}/rooms/ABC123`);
    expect(showNotificationMock).toHaveBeenCalledWith("Link copied");
  });

  it("makes Invite the primary action for a lone host and keeps Start's reason", () => {
    seedLobby({ alone: true });
    const wrapper = mountLobby();
    const start = wrapper.container.querySelector<HTMLButtonElement>(".lobby-main__start")!;

    expect(wrapper.container.querySelector(".lobby-invite")!.classList).toContain("hd-btn--primary");
    expect(start.disabled).toBe(true);
    expect(start.textContent).toContain("Waiting for players (need 2+)");
  });

  it("drops Invite to secondary once a friend has joined", () => {
    seedLobby();
    const wrapper = mountLobby();

    expect(wrapper.container.querySelector(".lobby-invite")!.classList).toContain("hd-btn--secondary");
  });

  it("shows how to play with the room's drawing time", async () => {
    const store = seedLobby();
    store.applySettingsUpdate({ difficulty: "medium", rounds: 4, drawingTimeLimit: 25, guessingTimeLimit: 45 });
    const wrapper = mountLobby();

    await fireEvent.click(wrapper.container.querySelector(".lobby-howto")!);
    await flushPromises();

    const dialog = wrapper.container.querySelector<HTMLDialogElement>("dialog[open]")!;
    expect(dialog.textContent).toContain("in 25 seconds");
    expect(dialog.textContent).toContain("Most points after the last round wins.");
  });

  it("does not claim the code was copied when clipboard access is denied", async () => {
    seedLobby();
    copyMock.mockRejectedValueOnce(new DOMException("Write permission denied.", "NotAllowedError"));
    const wrapper = mountLobby();

    await fireEvent.click(wrapper.container.querySelector(".room-code-chip")!);
    await flushPromises();

    expect(copyMock).toHaveBeenCalledWith("ABC123");
    expect(showNotificationMock).not.toHaveBeenCalled();
  });

  it("lets the host manage shared drawpad visibility and clearing", async () => {
    const store = seedLobby();
    store.applyPartialStroke("p2", { color: "#000", width: 2, points: [1, 1] }, true);
    const wrapper = mountLobby();

    await fireEvent.click(wrapper.container.querySelector('[aria-label="Clear for all"]')!);
    expect(store.currentStrokes).toHaveLength(0);
    expect(sendMock).toHaveBeenCalledWith({ type: "drawpad_clear" });

    await fireEvent.click(wrapper.container.querySelector('[aria-label="Hide for all"]')!);
    expect(store.roomPadVisible).toBe(false);
    expect(sendMock).toHaveBeenCalledWith({ type: "pad_visibility", visible: false });
  });

  it("shows waiting copy for non-host players and toggles their local pad", async () => {
    const store = seedLobby({ host: false });
    const wrapper = mountLobby();

    expect(wrapper.container.textContent).toContain("Waiting for host to start the game");
    expect(Boolean(wrapper.container.querySelector(".lobby-main__start"))).toBe(false);

    await fireEvent.click(wrapper.container.querySelector('[aria-label="Hide my pad"]')!);

    expect(store.localPadVisible).toBe(false);
  });
});

vi.mock("@/components/SharedDrawpad.svelte", async () => ({
  default: (await import("./fixtures/SharedDrawpad.svelte")).default,
}));
vi.mock("@/components/GameSettingsPanel.svelte", async () => ({
  default: (await import("./fixtures/GameSettingsPanel.svelte")).default,
}));
vi.mock("@/components/PlayerListPanel.svelte", async () => ({
  default: (await import("./fixtures/PlayerListPanel.svelte")).default,
}));
