import { fireEvent, render } from "@testing-library/svelte";
import { tick as nextTick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DrawingPhase from "@/components/DrawingPhase.svelte";
import { useGameConnection } from "@/composables/useGameConnection.svelte";
import { DRAWING_PAPER } from "@/config/drawing";
import { useGameStore } from "@/stores/game.svelte";
import GameView from "@/views/GameView.svelte";

const canvasMocks = vi.hoisted(() => ({
  canvasRef: { toDataURL: () => "data:image/png;base64,DRAWING" },
  cleanup: vi.fn(),
  clear: vi.fn(),
  currentColor: "#111",
  currentWidth: 4,
  initCanvas: vi.fn(),
  replaceStrokes: vi.fn(),
  setColor: vi.fn(),
  setWidth: vi.fn(),
  strokes: [],
  undo: vi.fn(),
}));

const sendMock = vi.hoisted(() => vi.fn());
const playMock = vi.hoisted(() => vi.fn());
const draftRestoreMock = vi.hoisted(() => vi.fn());
const draftClearMock = vi.hoisted(() => vi.fn());
const leaveRoomMock = vi.hoisted(() => vi.fn());

vi.mock("@/composables/useDrawingCanvas.svelte", () => ({
  useDrawingCanvas: () => canvasMocks,
}));

const encodeDrawingMock = vi.hoisted(() => vi.fn(async () => "data:image/webp;base64,DRAWING"));

vi.mock("@/lib/drawingImage", () => ({
  encodeDrawing: encodeDrawingMock,
}));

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
  useGameTimer: () => ({ timeLeft: 45, isWarning: false, stop: vi.fn() }),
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

function seedDrawing() {
  const store = useGameStore();
  store.setPlayers([{ id: "p1", name: "Alice" }]);
  store.localPlayerId = "p1";
  store.onStartRound({
    round: 1,
    cards: {
      p1: {
        category: "Animals",
        items: ["cat", "dog"],
      },
    },
  });
  return store;
}

function mountPhase() {
  return render(DrawingPhase);
}

describe("DrawingPhase", () => {
  beforeEach(() => {
    useGameStore().reset();
    useGameStore().setLocalPlayer("", "");
    for (const mock of Object.values(canvasMocks)) {
      if (typeof mock === "function") mock.mockReset();
    }
    sendMock.mockReset();
    sendMock.mockReturnValue(true);
    playMock.mockReset();
    draftRestoreMock.mockReset();
    draftClearMock.mockReset();
    leaveRoomMock.mockReset();
    seedDrawing();
  });

  it("initializes the canvas and renders the assigned card", () => {
    const wrapper = mountPhase();

    expect(playMock).toHaveBeenCalledWith("roundStart");
    expect(canvasMocks.initCanvas).toHaveBeenCalledWith(expect.any(HTMLCanvasElement));
    expect(draftRestoreMock).toHaveBeenCalledTimes(1);
    expect(wrapper.container.textContent).toContain("Animals");
    expect(wrapper.container.textContent).toContain("cat");
  });

  it("toggles checklist items", async () => {
    const wrapper = mountPhase();
    const firstItem = wrapper.container.querySelector(".category-card__item") as HTMLElement;

    expect(firstItem.getAttribute("aria-pressed")).toBe("false");

    await fireEvent.click(firstItem);

    expect((wrapper.container.querySelector(".category-card__item") as HTMLElement).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("submits the canvas drawing and ready status once", async () => {
    const store = useGameStore();
    const wrapper = mountPhase();

    await fireEvent.click(wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLElement);
    await fireEvent.click(wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLElement);

    expect(playMock).toHaveBeenCalledWith("click");
    expect(sendMock).toHaveBeenCalledWith({
      type: "draw_stroke",
      playerId: "p1",
      drawing: "data:image/webp;base64,DRAWING",
    });
    expect(encodeDrawingMock).toHaveBeenCalledWith(canvasMocks.canvasRef, expect.any(String));
    expect(sendMock).toHaveBeenCalledWith({ type: "player_ready", playerId: "p1" });
    expect(sendMock.mock.calls.filter(([event]) => event.type === "player_ready")).toHaveLength(1);
    expect(store.players.get("p1")?.drawing).toBe("data:image/webp;base64,DRAWING");
    expect(draftClearMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a drawing finished while reconnecting and sends it once the socket is back", async () => {
    const store = useGameStore();
    const connection = useGameConnection();
    connection.connectionStatus = "reconnecting";
    sendMock.mockReturnValue(false);
    const wrapper = mountPhase();
    const finish = () => wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLButtonElement;

    await fireEvent.click(finish());
    expect(draftClearMock).not.toHaveBeenCalled();
    expect(finish().disabled).toBe(true);

    sendMock.mockReset();
    sendMock.mockReturnValue(true);
    connection.connectionStatus = "connected";
    await nextTick();
    expect(sendMock).not.toHaveBeenCalled();
    store.applyRoomState({
      type: "room_state",
      players: [{ id: "p1", name: "Alice" }],
      gamePhase: "drawing",
      currentRound: 1,
    } as never);
    await nextTick();
    connection.connectionStatus = "reconnecting";
    await nextTick();
    connection.connectionStatus = "connected";
    store.applyRoomState({
      type: "room_state",
      players: [{ id: "p1", name: "Alice" }],
      gamePhase: "drawing",
      currentRound: 1,
    } as never);
    await nextTick();

    expect(sendMock.mock.calls.map(([event]) => event.type)).toEqual(["draw_stroke", "player_ready"]);
    expect(draftClearMock).toHaveBeenCalledTimes(1);
    expect(store.players.get("p1")?.drawing).toBe("data:image/webp;base64,DRAWING");
  });

  it("sends a resent drawing once when another snapshot lands while it encodes", async () => {
    const store = useGameStore();
    const connection = useGameConnection();
    connection.connectionStatus = "reconnecting";
    sendMock.mockReturnValue(false);
    const wrapper = mountPhase();
    await fireEvent.click(wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLElement);

    sendMock.mockReset();
    sendMock.mockReturnValue(true);
    let finishEncode = (_value: string) => {};
    encodeDrawingMock.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishEncode = resolve;
        }),
    );
    const snapshot = () =>
      store.applyRoomState({
        type: "room_state",
        players: [{ id: "p1", name: "Alice" }],
        gamePhase: "drawing",
        currentRound: 1,
      } as never);
    connection.connectionStatus = "connected";
    snapshot();
    await nextTick();
    snapshot();
    await nextTick();
    finishEncode("data:image/webp;base64,DRAWING");
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalled());
    await nextTick();

    expect(sendMock.mock.calls.map(([event]) => event.type)).toEqual(["draw_stroke", "player_ready"]);
  });

  it("drops a drawing whose round ended while it encoded", async () => {
    const store = useGameStore();
    store.currentRound = 1;
    let finishEncode = (_value: string) => {};
    encodeDrawingMock.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishEncode = resolve;
        }),
    );
    const wrapper = mountPhase();
    await fireEvent.click(wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLElement);

    store.currentRound = 2;
    finishEncode("data:image/webp;base64,DRAWING");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("drops a drawing left unsent when the rejoin snapshot shows the next round", async () => {
    const store = useGameStore();
    const connection = useGameConnection();
    connection.connectionStatus = "reconnecting";
    sendMock.mockReturnValue(false);
    const wrapper = mountPhase();
    await fireEvent.click(wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLElement);

    sendMock.mockReset();
    sendMock.mockReturnValue(true);
    connection.connectionStatus = "connected";
    await nextTick();
    store.applyRoomState({
      type: "room_state",
      players: [{ id: "p1", name: "Alice" }],
      gamePhase: "drawing",
      currentRound: 2,
    } as never);
    await nextTick();

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("starts as submitted when the room snapshot already holds this player's drawing", () => {
    useGameStore().setPlayerDrawing("p1", "data:image/webp;base64,SENT");
    const wrapper = mountPhase();

    expect((wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("encodes the drawing over the fixed paper colour, whatever the theme", async () => {
    const wrapper = mountPhase();
    await fireEvent.click(wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLElement);

    expect(encodeDrawingMock).toHaveBeenCalledWith(canvasMocks.canvasRef, DRAWING_PAPER);
  });

  it("still marks the player ready when the canvas is gone", async () => {
    const original = canvasMocks.canvasRef;
    canvasMocks.canvasRef = null as unknown as typeof original;
    try {
      const wrapper = mountPhase();
      await fireEvent.click(wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLElement);

      expect(sendMock).not.toHaveBeenCalledWith(expect.objectContaining({ type: "draw_stroke" }));
      expect(sendMock).toHaveBeenCalledWith({ type: "player_ready", playerId: "p1" });
    } finally {
      canvasMocks.canvasRef = original;
    }
  });

  it("forwards toolbar actions to the drawing canvas", async () => {
    const wrapper = mountPhase();

    await fireEvent.click(wrapper.getByRole("button", { name: "Red", exact: true }));
    await fireEvent.click(wrapper.getByRole("button", { name: "Large brush", exact: true }));
    await fireEvent.click(wrapper.getByRole("button", { name: "Undo", exact: true }));
    await fireEvent.click(wrapper.getByRole("button", { name: "Clear", exact: true }));

    expect(canvasMocks.setColor).toHaveBeenCalledWith("#d55e00");
    expect(canvasMocks.setWidth).toHaveBeenCalledWith(10);
    expect(canvasMocks.undo).toHaveBeenCalledTimes(1);
    expect(canvasMocks.clear).toHaveBeenCalledTimes(1);
  });

  it("asks before leaving mid-drawing from the header", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(); // jsdom has no modal dialogs
    HTMLDialogElement.prototype.close = vi.fn();
    const wrapper = mountPhase();

    await fireEvent.click(wrapper.getByRole("button", { name: "Leave", exact: true }));
    await nextTick();

    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled();
    expect(leaveRoomMock).not.toHaveBeenCalled();
  });
  it("starts the next drawing round fresh when the client missed everything in between", async () => {
    const store = useGameStore();
    const wrapper = render(GameView);
    await nextTick();
    const finish = () => wrapper.container.querySelector(".drawing-phase__finish-desktop") as HTMLButtonElement;
    await fireEvent.click(finish());
    expect(finish().disabled).toBe(true);

    store.applyRoomState({
      type: "room_state",
      players: [{ id: "p1", name: "Alice" }],
      gamePhase: "drawing",
      currentRound: 2,
      drawings: {},
    } as never);
    await nextTick();

    expect(store.players.get("p1")?.drawing).toBeUndefined();
    expect(finish().disabled).toBe(false);
  });

  it("starts the next guessing round fresh when the client missed everything in between", async () => {
    const store = useGameStore();
    const guessing = (round: number) =>
      ({
        type: "room_state",
        players: [
          { id: "p1", name: "Alice" },
          { id: "p2", name: "Bob" },
        ],
        gamePhase: "guessing",
        currentRound: round,
        guessTargets: { p1: "p2" },
        drawings: { p2: `data:r${round}` },
      }) as never;
    store.applyRoomState(guessing(1));
    const wrapper = render(GameView);
    await nextTick();
    const firstGuess = () =>
      wrapper.container.querySelector(".guess-input input, input.guess-input") as HTMLInputElement;
    await fireEvent.input(firstGuess(), { target: { value: "cat" } });
    expect(firstGuess().value).toBe("cat");

    store.applyRoomState(guessing(2));
    await nextTick();

    expect(firstGuess().value).toBe("");
  });

  it("submits the unfinished drawing when the server advances to guessing", async () => {
    const store = useGameStore();
    const wrapper = render(GameView);
    await nextTick();
    expect(canvasMocks.initCanvas).toHaveBeenCalledTimes(1);
    store.onStartGuessing({ guessingStartTime: Date.now(), guessTargets: {} });
    await nextTick();
    expect(store.gamePhase).toBe("guessing");
    expect(wrapper.container.querySelector(".guessing-phase")).not.toBeNull();
    expect(canvasMocks.cleanup).toHaveBeenCalledTimes(1);
    expect(encodeDrawingMock).toHaveBeenCalled();
    // The encode finishes after the drawing view is gone; the send must still happen.
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith({ type: "player_ready", playerId: "p1" }));
    expect(sendMock).toHaveBeenCalledWith({
      type: "draw_stroke",
      playerId: "p1",
      drawing: "data:image/webp;base64,DRAWING",
    });
    expect(sendMock).toHaveBeenCalledWith({ type: "player_ready", playerId: "p1" });
  });
});
