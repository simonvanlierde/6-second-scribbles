import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";

const flushPromises = async () => {
  await Promise.resolve();
  await tick();
  await Promise.resolve();
  await tick();
};

import { beforeEach, describe, expect, it, vi } from "vitest";

import HomeCreateJoin from "@/components/home/HomeCreateJoin.svelte";
import { t } from "@/i18n";
import { ApiError } from "@/lib/api";
import { useGameStore } from "@/stores/game.svelte";

const apiRequestMock = vi.fn();
const connectMock = vi.fn();
const openForNameMock = vi.fn();
const pushMock = vi.fn();
const showNotificationMock = vi.fn();

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

vi.mock("@/composables/useGameConnection.svelte", () => ({
  useGameConnection: () => ({ connect: connectMock }),
}));

vi.mock("@/composables/useSettingsPanel.svelte", () => ({
  useSettingsPanel: () => ({ openForName: openForNameMock }),
}));

vi.mock("@/composables/notifications.svelte", () => ({
  showNotification: (...args: unknown[]) => showNotificationMock(...args),
}));

vi.mock("@/shared/nameGenerator", () => ({
  generateRandomName: () => "Sketchy Guest",
}));

vi.mock("@/shared/playerIdentity", () => ({
  getOrCreatePlayerId: () => "player-1",
}));

vi.mock("@/router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

function mountPanel() {
  return render(HomeCreateJoin);
}

describe("HomeCreateJoin", () => {
  beforeEach(() => {
    useGameStore().reset();
    useGameStore().setLocalPlayer("", "");
    apiRequestMock.mockReset();
    connectMock.mockReset();
    openForNameMock.mockReset();
    pushMock.mockReset();
    showNotificationMock.mockReset();
  });

  it("opens the name prompt before creating a room without a player name", async () => {
    const wrapper = mountPanel();

    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button"))[0]!);

    expect(openForNameMock).toHaveBeenCalledWith(expect.any(Function));
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("creates a room and navigates when the player has a name", async () => {
    const store = useGameStore();
    store.localPlayerName = "Simon";
    apiRequestMock.mockResolvedValueOnce({ room_code: "ABC123" });

    const wrapper = mountPanel();
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button"))[0]!);
    await flushPromises();

    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/rooms/",
      expect.objectContaining({
        method: "POST",
      }),
    );
    expect(store.localPlayerId).toBe("player-1");
    expect(store.roomCode).toBe("ABC123");
    expect(connectMock).toHaveBeenCalledWith("ABC123");
    expect(pushMock).toHaveBeenCalledWith({ name: "room", params: { roomCode: "ABC123" } });
  });

  it("creates one room when Create is clicked twice before the server answers", async () => {
    useGameStore().localPlayerName = "Simon";
    const { promise, resolve: answer } = Promise.withResolvers<{ room_code: string }>();
    apiRequestMock.mockReturnValueOnce(promise);

    const wrapper = mountPanel();
    const create = Array.from(wrapper.container.querySelectorAll("button"))[0]!;
    await fireEvent.click(create);
    await fireEvent.click(create);
    answer({ room_code: "ABC123" });
    await flushPromises();

    expect(apiRequestMock).toHaveBeenCalledTimes(1);
    expect(pushMock).toHaveBeenCalledTimes(1);
  });

  it("explains a refused room creation (429) instead of asking to retry", async () => {
    const store = useGameStore();
    store.localPlayerName = "Simon";
    apiRequestMock.mockRejectedValueOnce(new ApiError(429, "Too many open rooms from your network."));

    const wrapper = mountPanel();
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button"))[0]!);
    await flushPromises();

    expect(showNotificationMock).toHaveBeenCalledWith(t("notifications.tooManyRooms"), "error");
    expect(t("notifications.tooManyRooms")).toContain("wait a few minutes");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("quick play assigns a generated name before joining a room", async () => {
    apiRequestMock.mockResolvedValueOnce({ room_code: "FAST01" });
    const store = useGameStore();

    const wrapper = mountPanel();
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button")).at(-1)!);
    await flushPromises();

    expect(store.localPlayerName).toBe("Sketchy Guest");
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/rooms/quick-play",
      expect.objectContaining({
        method: "POST",
      }),
    );
    expect(connectMock).toHaveBeenCalledWith("FAST01");
  });

  it("quick play explains a refused room (429) and stays on the home screen", async () => {
    apiRequestMock.mockRejectedValueOnce(new ApiError(429, "Too many open rooms from your network."));

    const wrapper = mountPanel();
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button")).at(-1)!);
    await flushPromises();

    expect(showNotificationMock).toHaveBeenCalledWith(t("notifications.tooManyRooms"), "error");
    expect(connectMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("quick play reports other failures as a connection problem", async () => {
    apiRequestMock.mockRejectedValueOnce(new ApiError(503, "Service unavailable"));

    const wrapper = mountPanel();
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button")).at(-1)!);
    await flushPromises();

    expect(showNotificationMock).toHaveBeenCalledWith(t("notifications.connectFailed"), "error");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("reports an invalid room code before checking the backend", async () => {
    const store = useGameStore();
    store.localPlayerName = "Simon";
    const wrapper = mountPanel();

    await fireEvent.input(wrapper.container.querySelector("input")!, { target: { value: "NOPE" } });
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button"))[1]!);

    expect(showNotificationMock).toHaveBeenCalledWith(
      expect.stringContaining("Room code must be 6 characters"),
      "error",
    );
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty", "", "Please enter a room code"],
    ["an invalid", "NOPE", "Room code must be 6 characters"],
  ])("reports %s code without asking a nameless player for a name first", async (_, value, message) => {
    const wrapper = mountPanel();

    if (value) await fireEvent.input(wrapper.container.querySelector("input")!, { target: { value } });
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button"))[1]!);

    expect(showNotificationMock).toHaveBeenCalledWith(expect.stringContaining(message), "error");
    expect(openForNameMock).not.toHaveBeenCalled();
  });

  it("asks a nameless player for a name before joining a valid code", async () => {
    const wrapper = mountPanel();

    await fireEvent.input(wrapper.container.querySelector("input")!, { target: { value: "ABC123" } });
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button"))[1]!);

    expect(openForNameMock).toHaveBeenCalledWith(expect.any(Function));
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("tunes the room code input for phone keyboards", () => {
    const code = mountPanel().container.querySelector("input")!;

    expect(code.getAttribute("autocapitalize")).toBe("characters");
    expect(code.getAttribute("autocorrect")).toBe("off");
    expect(code.getAttribute("spellcheck")).toBe("false");
    expect(code.getAttribute("autocomplete")).toBe("off");
  });

  it("joins a pasted lowercase code with stray spaces, on Enter", async () => {
    const store = useGameStore();
    store.localPlayerName = "Simon";
    apiRequestMock.mockResolvedValueOnce({ exists: true });
    const wrapper = mountPanel();
    const code = wrapper.container.querySelector("input")!;

    await fireEvent.input(code, { target: { value: "ab12cd" } });
    await fireEvent.keyDown(code, { key: "Enter" });
    await flushPromises();

    expect(apiRequestMock).toHaveBeenCalledWith("/api/rooms/AB12CD/status", expect.anything());
    expect(pushMock).toHaveBeenCalledWith({ name: "room", params: { roomCode: "AB12CD" } });
  });

  it("stays on Home when the room does not exist", async () => {
    const store = useGameStore();
    store.localPlayerName = "Simon";
    apiRequestMock.mockResolvedValueOnce({ exists: false });
    const wrapper = mountPanel();

    await fireEvent.input(wrapper.container.querySelector("input")!, { target: { value: "zzzzzz" } });
    await fireEvent.click(Array.from(wrapper.container.querySelectorAll("button"))[1]!);
    await flushPromises();

    expect(showNotificationMock).toHaveBeenCalledWith(t("notifications.roomDoesNotExist"), "error");
    expect(pushMock).not.toHaveBeenCalled();
  });
});
