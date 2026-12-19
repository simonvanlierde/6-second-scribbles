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
import RoomAccessView from "@/views/RoomAccessView.svelte";

const connectMock = vi.fn();
const fetchMock = vi.fn();
const pushMock = vi.fn();
const routeState = { roomCode: "ROOM01" };

vi.mock("@/router", () => ({
  useRoute: () => ({
    params: routeState,
  }),
  useRouter: () => ({
    push: pushMock,
  }),
}));

vi.mock("@/composables/useGameConnection.svelte", () => ({
  useGameConnection: () => ({
    connect: connectMock,
  }),
}));

beforeEach(() => {
  useGameStore().reset();
  useGameStore().localPlayerId = "";
  routeState.roomCode = "ROOM01";
  connectMock.mockClear();
  pushMock.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal(
    "fetch",
    fetchMock.mockResolvedValue({
      json: async () => ({ exists: true, players: 2, game_phase: "lobby" }),
    } as Response),
  );
});

function pointer(kind: "fine" | "coarse") {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) => ({ matches: query === `(pointer: ${kind})` }) as MediaQueryList,
  );
}

const buttonNamed = (container: HTMLElement, name: RegExp) =>
  Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.match(name));

describe("RoomAccessView", () => {
  it("says which game this is, the room, its phase and what happens next", async () => {
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    const card = wrapper.container.querySelector(".access-card")!;
    expect(card.querySelector(".hd-logo")).not.toBeNull();
    expect(card.querySelector(".access-brand")!.textContent).toContain("Six Second Scribbles");
    expect(wrapper.getByRole("heading", { level: 1 }).textContent).toBe("Join room ROOM01");
    expect(card.querySelector(".access-phase")!.textContent!.trim()).toBe("Lobby");
    expect(card.textContent).toContain("The host starts the game when everyone is in.");
  });

  it.each([
    ["drawing", "Game in progress", "You can watch now"],
    ["round_results", "Round results", "play from the next round"],
    ["final_results", "Final results", "play the next one"],
  ])("tells a visitor what happens next during %s", async (phase, pill, next) => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ exists: true, players: 3, game_phase: phase }),
    } as Response);
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    expect(wrapper.container.querySelector(".access-phase")!.textContent!.trim()).toBe(pill);
    expect(wrapper.container.textContent).toContain(next);
  });

  it("labels the name field once and shows no hint before a Join attempt", async () => {
    useGameStore().localPlayerName = "";
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    const input = wrapper.getByLabelText("Your name") as HTMLInputElement;
    expect(input.placeholder).toBe("");
    expect(wrapper.container.querySelector("#join-hint")).toBeNull();
    expect(wrapper.container.textContent!.match(/your name/gi)).toHaveLength(1);
  });

  it("focuses the name field on load with a mouse or trackpad", async () => {
    pointer("fine");
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    expect(document.activeElement).toBe(wrapper.container.querySelector("input.name-input"));
  });

  it("leaves focus alone on a touch screen, so the keyboard does not cover the page", async () => {
    pointer("coarse");
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    expect(wrapper.container.querySelector("input.name-input")).not.toBeNull();
    expect(document.activeElement).not.toBe(wrapper.container.querySelector("input.name-input"));
  });

  it.each([
    ["a missing room", "ROOM01"],
    ["an invalid code", "BAD!!"],
  ])("offers to create a room for %s", async (_case, code) => {
    routeState.roomCode = code;
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => ({
      json: async () => (url.endsWith("/status") ? { exists: false } : { room_code: "NEW123" }),
    }));
    useGameStore().localPlayerName = "Alice";
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    expect(buttonNamed(wrapper.container, /back to home/i)).toBeDefined();
    const create = buttonNamed(wrapper.container, /create room/i)!;
    expect(create.className).toContain("hd-btn--primary");
    await fireEvent.click(create);
    await flushPromises();

    expect(connectMock).toHaveBeenCalledWith("NEW123");
    expect(pushMock).toHaveBeenCalledWith({ name: "room", params: { roomCode: "NEW123" } });
  });

  it("renders the join form for an existing lobby room", async () => {
    const store = useGameStore();
    store.localPlayerName = "";

    const wrapper = render(RoomAccessView);

    await flushPromises();
    await tick();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(wrapper.container.textContent).toContain("Your name");
    expect(wrapper.container.textContent).toContain("Join room");
    expect(wrapper.container.textContent).toContain("2 players in room");
    expect(Boolean(wrapper.container.querySelector("dialog[open]"))).toBe(false);
    expect(Boolean(wrapper.container.querySelector("input.name-input"))).toBe(true);
  });

  it.each([
    ["clicking Join", (join: HTMLButtonElement) => fireEvent.click(join)],
    ["pressing Enter", (_: HTMLButtonElement, input: HTMLInputElement) => fireEvent.keyUp(input, { key: "Enter" })],
  ])("asks for a name on screen after %s with an empty name", async (_case, act) => {
    pointer("coarse");
    useGameStore().localPlayerName = "";
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    const join = buttonNamed(wrapper.container, /join room/i)!;
    const input = wrapper.container.querySelector("input.name-input") as HTMLInputElement;
    expect(join.disabled).toBe(false);

    await act(join, input);
    await tick();

    const hint = wrapper.container.querySelector("#join-hint")!;
    expect(hint.textContent).toContain("Enter your name to join");
    expect(hint.classList.contains("sr-only")).toBe(false);
    expect(input.getAttribute("aria-describedby")).toBe("join-hint");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(input);
    expect(connectMock).not.toHaveBeenCalled();

    await fireEvent.input(input, { target: { value: "Ann" } });
    await tick();

    expect(wrapper.container.querySelector("#join-hint")).toBeNull();
    expect(input.hasAttribute("aria-describedby")).toBe(false);
    expect(input.hasAttribute("aria-invalid")).toBe(false);
  });

  it("says why a name of only invisible characters cannot join", async () => {
    pointer("coarse");
    useGameStore().localPlayerName = "\u200b\u3164";
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    await fireEvent.click(buttonNamed(wrapper.container, /join room/i)!);
    await tick();

    expect(wrapper.container.querySelector("#join-hint")?.textContent).toContain(
      "Your name needs at least one letter, number or symbol",
    );
    expect(connectMock).not.toHaveBeenCalled();
  });

  it("stops phones from autocorrecting the player name", async () => {
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    const name = wrapper.container.querySelector("input.name-input")!;
    expect(name.getAttribute("autocorrect")).toBe("off");
    expect(name.getAttribute("spellcheck")).toBe("false");
  });

  it("prefills the saved name but waits for an explicit join action", async () => {
    const store = useGameStore();
    store.localPlayerName = "Alice";

    const wrapper = render(RoomAccessView);

    await flushPromises();
    await tick();

    expect((wrapper.container.querySelector("input.name-input")! as HTMLInputElement).value).toBe("Alice");
    expect(connectMock).not.toHaveBeenCalled();
  });

  it("joins the room only when the user clicks the join button", async () => {
    const store = useGameStore();
    store.localPlayerName = "Alice";

    const wrapper = render(RoomAccessView);

    await flushPromises();
    await tick();

    const joinButton = Array.from(wrapper.container.querySelectorAll("button")).find((button) =>
      button.textContent?.match(/join room/i),
    );
    await fireEvent.click(joinButton!);

    expect(connectMock).toHaveBeenCalledWith("ROOM01");
    expect(store.roomCode).toBe("ROOM01");
  });

  it("switches to watch mode for an in-progress room", async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ exists: true, players: 2, game_phase: "drawing" }),
    } as Response);

    const store = useGameStore();
    store.localPlayerName = "Alice";

    const wrapper = render(RoomAccessView);

    await flushPromises();
    await tick();

    expect(wrapper.container.textContent).toContain("Game in progress");
    expect(wrapper.container.textContent).toContain("Watch room");

    const watchButton = Array.from(wrapper.container.querySelectorAll("button")).find((button) =>
      button.textContent?.match(/watch room/i),
    );
    await fireEvent.click(watchButton!);

    expect(connectMock).toHaveBeenCalledWith("ROOM01", { observeOnly: true });
    expect(store.localPlayerId).toBe("");
  });

  it("explains the game with the room's drawing time, after the Join button", async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ exists: true, players: 2, game_phase: "lobby", drawing_time_limit: 40 }),
    } as Response);
    const wrapper = render(RoomAccessView);
    await flushPromises();
    await tick();

    const buttons = Array.from(wrapper.container.querySelectorAll("button"));
    const join = buttons.findIndex((button) => button.textContent?.match(/join room/i));
    const howTo = buttons.findIndex((button) => button.textContent?.match(/how to play/i));
    expect(howTo).toBeGreaterThan(join);

    await fireEvent.click(buttons[howTo]!);
    await flushPromises();
    expect(wrapper.container.querySelector("dialog[open]")!.textContent).toContain("in 40 seconds");
  });

  it("shows a friendly message for missing rooms", async () => {
    fetchMock.mockResolvedValueOnce({
      json: async () => ({ exists: false }),
    } as Response);

    const wrapper = render(RoomAccessView);

    await flushPromises();
    await tick();

    expect(wrapper.container.textContent).toContain("Room not found");
    expect(wrapper.container.textContent).toContain("This room does not exist.");
    expect(
      Array.from(wrapper.container.querySelectorAll("button")).some((button) =>
        button.textContent?.match(/back to home/i),
      ),
    ).toBe(true);
  });

  it("rejects invalid room codes before hitting the network", async () => {
    routeState.roomCode = "BAD!!";

    const wrapper = render(RoomAccessView);

    await flushPromises();
    await tick();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(wrapper.container.textContent).toContain("Invalid room code");
    expect(wrapper.container.textContent).toContain("Room codes are 6 characters");
  });
});
