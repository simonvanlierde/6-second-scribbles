import { fireEvent, render } from "@testing-library/svelte";
import { tick as nextTick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GuessingPhase from "@/components/GuessingPhase.svelte";
import { useGameConnection } from "@/composables/useGameConnection.svelte";
import { useGameStore } from "@/stores/game.svelte";

const sendMock = vi.fn();
const playMock = vi.fn();
const leaveRoomMock = vi.fn();
const draftRestoreMock = vi.fn();
const draftClearMock = vi.fn();

// The real module's connectionStatus is reactive state, so flipping it drives the resend effect.
vi.mock("@/composables/useGameConnection.svelte", async (importActual) => {
  const actual = await importActual<typeof import("@/composables/useGameConnection.svelte")>();
  const connection = actual.useGameConnection();
  return {
    useGameConnection: () => ({
      get connectionStatus() {
        return connection.connectionStatus;
      },
      set connectionStatus(value) {
        connection.connectionStatus = value;
      },
      send: sendMock,
    }),
  };
});

vi.mock("@/composables/useGameTimer.svelte", () => ({
  useGameTimer: () => ({ timeLeft: 30, isWarning: false, stop: vi.fn() }),
}));

vi.mock("@/composables/useLeaveRoom", () => ({
  useLeaveRoom: () => ({ leaveRoom: leaveRoomMock }),
}));

vi.mock("@/composables/useRoundDraft", () => ({
  useRoundDraft: () => ({ restore: draftRestoreMock, clear: draftClearMock }),
}));

vi.mock("@/composables/useSound.svelte", () => ({
  useSound: () => ({ play: playMock }),
}));

function seedGuessing() {
  const store = useGameStore();
  store.setPlayers([
    { id: "p1", name: "Alice" },
    { id: "p2", name: "Bob" },
  ]);
  store.localPlayerId = "p1";
  store.setPlayerDrawing("p2", "data:image/png;base64,BBBB");
  store.onStartGuessing({ guessingStartTime: Date.now(), guessTargets: { p1: "p2" } });
  return store;
}

describe("GuessingPhase", () => {
  beforeEach(() => {
    useGameStore().reset();
    useGameStore().setLocalPlayer("", "");
    HTMLDialogElement.prototype.showModal = vi.fn();
    HTMLDialogElement.prototype.close = vi.fn();
    sendMock.mockReset();
    sendMock.mockReturnValue(true);
    playMock.mockReset();
    leaveRoomMock.mockReset();
    draftRestoreMock.mockReset();
    draftClearMock.mockReset();
    seedGuessing();
  });

  it("renders the assigned drawing and seeds an empty guess input", () => {
    const wrapper = render(GuessingPhase);

    expect(wrapper.container.textContent).toContain("Guess Bob's drawing");
    expect(wrapper.container.querySelector("img.drawing-frame__img")?.getAttribute("src")).toBe(
      "data:image/png;base64,BBBB",
    );
    expect(wrapper.container.querySelectorAll("input.guess-input")).toHaveLength(1);
    expect(draftRestoreMock).toHaveBeenCalledTimes(1);
  });

  it("adds another input as guesses are typed and submits non-empty guesses", async () => {
    const wrapper = render(GuessingPhase);

    await fireEvent.input(wrapper.container.querySelector("input.guess-input") as HTMLElement, {
      target: { value: "cat" },
    });

    expect(wrapper.container.querySelectorAll("input.guess-input")).toHaveLength(2);

    await fireEvent.click(wrapper.container.querySelector(".guess-card__submit") as HTMLElement);

    expect(playMock).toHaveBeenCalledWith("click");
    expect(sendMock).toHaveBeenCalledWith({
      type: "submit_guess",
      playerId: "p1",
      targetPlayerId: "p2",
      guesses: ["cat"],
    });
    expect(sendMock).toHaveBeenCalledWith({ type: "player_ready", playerId: "p1" });
    expect(draftClearMock).toHaveBeenCalledTimes(1);
    expect(wrapper.container.textContent).toContain("Guesses submitted");
  });

  it("keeps guesses submitted while reconnecting and sends them once the socket is back", async () => {
    const store = useGameStore();
    const connection = useGameConnection();
    connection.connectionStatus = "reconnecting";
    sendMock.mockReturnValue(false);
    const wrapper = render(GuessingPhase);

    await fireEvent.input(wrapper.container.querySelector("input.guess-input") as HTMLElement, {
      target: { value: "cat" },
    });
    await fireEvent.click(wrapper.container.querySelector(".guess-card__submit") as HTMLElement);
    expect(draftClearMock).not.toHaveBeenCalled();

    sendMock.mockReset();
    sendMock.mockReturnValue(true);
    connection.connectionStatus = "connected";
    await nextTick();
    expect(sendMock).not.toHaveBeenCalled();
    store.applyRoomState({
      type: "room_state",
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
      gamePhase: "guessing",
      currentRound: store.currentRound,
      guessTargets: { p1: "p2" },
    } as never);
    await nextTick();
    connection.connectionStatus = "reconnecting";
    await nextTick();
    connection.connectionStatus = "connected";
    store.applyRoomState({
      type: "room_state",
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
      gamePhase: "guessing",
      currentRound: store.currentRound,
      guessTargets: { p1: "p2" },
    } as never);
    await nextTick();

    expect(sendMock.mock.calls.map(([event]) => event)).toEqual([
      { type: "submit_guess", playerId: "p1", targetPlayerId: "p2", guesses: ["cat"] },
      { type: "player_ready", playerId: "p1" },
    ]);
    expect(draftClearMock).toHaveBeenCalledTimes(1);
  });

  it("drops guesses left unsent when the rejoin snapshot shows the next round", async () => {
    const store = useGameStore();
    const connection = useGameConnection();
    connection.connectionStatus = "reconnecting";
    sendMock.mockReturnValue(false);
    const wrapper = render(GuessingPhase);
    await fireEvent.input(wrapper.container.querySelector("input.guess-input") as HTMLElement, {
      target: { value: "cat" },
    });
    await fireEvent.click(wrapper.container.querySelector(".guess-card__submit") as HTMLElement);

    sendMock.mockReset();
    sendMock.mockReturnValue(true);
    connection.connectionStatus = "connected";
    await nextTick();
    store.applyRoomState({
      type: "room_state",
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
      gamePhase: "guessing",
      currentRound: store.currentRound + 1,
      guessTargets: { p1: "p2" },
    } as never);
    await nextTick();

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("keeps the scrolling guess panel reachable by keyboard once nothing in it can take focus", async () => {
    const wrapper = render(GuessingPhase);
    const panel = wrapper.container.querySelector(".guess-panel") as HTMLElement;
    expect(panel.getAttribute("aria-label")).toBe("Your guesses");

    await fireEvent.input(wrapper.container.querySelector("input.guess-input") as HTMLElement, {
      target: { value: "cat" },
    });
    await fireEvent.click(wrapper.container.querySelector(".guess-card__submit") as HTMLElement);

    expect(panel.getAttribute("tabindex")).toBe("0");
  });

  it("keeps keyboard focus on the guess panel when submitting removes the button", async () => {
    const wrapper = render(GuessingPhase);
    await fireEvent.input(wrapper.container.querySelector("input.guess-input") as HTMLElement, {
      target: { value: "cat" },
    });
    await fireEvent.click(wrapper.container.querySelector(".guess-card__submit") as HTMLElement);
    await nextTick();

    expect(document.activeElement).toBe(wrapper.container.querySelector(".guess-panel"));
    wrapper.unmount();
  });

  it("confirms before submitting an empty guess list", async () => {
    const wrapper = render(GuessingPhase);

    await fireEvent.click(wrapper.container.querySelector(".guess-card__submit") as HTMLElement);

    expect(wrapper.container.textContent).toContain("No guesses entered");
    expect(sendMock).not.toHaveBeenCalledWith(expect.objectContaining({ type: "submit_guess" }));

    await fireEvent.click(wrapper.getAllByTestId("hd-dialog-confirm")[1] as HTMLElement);

    expect(sendMock).toHaveBeenCalledWith({
      type: "submit_guess",
      playerId: "p1",
      targetPlayerId: "p2",
      guesses: [],
    });
  });

  it("shows a waiting state when no drawing is assigned", () => {
    const store = useGameStore();
    store.guessTargets = {};

    const wrapper = render(GuessingPhase);

    expect(wrapper.container.textContent).toContain("Waiting for your assigned drawing");
  });

  it("asks before leaving mid-guessing from the header", async () => {
    const wrapper = render(GuessingPhase);

    await fireEvent.click(wrapper.getByRole("button", { name: "Leave", exact: true }));
    await nextTick();

    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled();
    expect(leaveRoomMock).not.toHaveBeenCalled();
  });
});
