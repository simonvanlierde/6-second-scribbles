import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/i18n";
import type { GalleryDrawing } from "@/shared/types";
import ResultsView from "@/views/ResultsView.svelte";

// cspell:ignore gemiddeld

const pushMock = vi.fn();
const sendMock = vi.fn();
const playMock = vi.fn();

type FinalScore = { playerId: string; playerName: string; score: number };

type StoreMock = {
  localPlayerId: string;
  localPlayerName: string;
  localPlayerColor: string;
  localAvatarColor: string;
  isHost: boolean;
  gamePhase: string;
  roomCode: string;
  readyCount: number;
  totalPlayers: number;
  maxRounds: number;
  currentRound: number;
  playersList: Array<{
    id: string;
    name: string;
    score: number;
    color?: string | null;
  }>;
  players: Map<string, { id: string; name: string; color?: string | null }>;
  difficulty: string;
  drawingHistory: GalleryDrawing[];
  totalGuessesMade: number;
  gameEndReason: "not_enough_players" | null;
  crowdFavorites: Array<{ playerId: string; round: number; reactions: number }>;
  getFinalScores: ReturnType<typeof vi.fn>;
  onRestartGame: ReturnType<typeof vi.fn>;
  startGameEvent: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
};

let storeMock: StoreMock;

const START_GAME = { type: "start_game", difficulty: "hard", rounds: 3, drawingTimeLimit: 45, guessingTimeLimit: 30 };

const renderSheetMock = vi.fn();
const saveFilesMock = vi.fn();
const notifyMock = vi.fn();

vi.mock("@/lib/gameSheet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gameSheet")>()),
  renderGameSheet: (...args: unknown[]) => renderSheetMock(...args),
}));

vi.mock("@/composables/useDrawingExport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/composables/useDrawingExport")>()),
  saveFiles: (...args: unknown[]) => saveFilesMock(...args),
}));

vi.mock("@/composables/notifications.svelte", () => ({
  showNotification: (...args: unknown[]) => notifyMock(...args),
}));

vi.mock("@/router", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/composables/useGameConnection.svelte", () => ({
  useGameConnection: () => ({ send: sendMock, disconnect: vi.fn() }),
}));

vi.mock("@/composables/useSound.svelte", () => ({
  useSound: () => ({ enabled: { value: false }, play: playMock }),
  SOUND_KEYS: { winner: "winner" },
}));

vi.mock("@/stores/game.svelte", () => ({
  useGameStore: () => storeMock,
}));

function createStoreMock(finalScores: FinalScore[], overrides: Partial<StoreMock> = {}): StoreMock {
  const playersList = finalScores.map((p) => ({
    id: p.playerId,
    name: p.playerName,
    score: p.score,
    color: "var(--avatar-1)",
  }));
  return {
    localPlayerId: "p1",
    localPlayerName: "Alice",
    localPlayerColor: "#ffb4a2",
    localAvatarColor: "#ffb4a2",
    isHost: true,
    gamePhase: "final_results",
    roomCode: "ROOM1",
    readyCount: 0,
    totalPlayers: 0,
    maxRounds: 5,
    currentRound: 5,
    lastCapturedRound: 5,
    playersList,
    players: new Map(playersList.map((p) => [p.id, p])),
    difficulty: "medium",
    drawingHistory: [],
    totalGuessesMade: 0,
    gameEndReason: null,
    crowdFavorites: [],
    getFinalScores: vi.fn(() => finalScores),
    onRestartGame: vi.fn(),
    startGameEvent: vi.fn(() => START_GAME),
    reset: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  pushMock.mockClear();
  sendMock.mockClear();
  playMock.mockClear();
  renderSheetMock.mockReset();
  saveFilesMock.mockClear();
  notifyMock.mockClear();
  storeMock = createStoreMock([
    { playerId: "p1", playerName: "Alice", score: 42 },
    { playerId: "p2", playerName: "Bob", score: 21 },
  ]);
});

describe("ResultsView", () => {
  it("renders the winner card with the top scorer", () => {
    const wrapper = render(ResultsView);
    const card = wrapper.container.querySelector(".winner-card");
    expect(Boolean(card)).toBe(true);
    expect(card?.textContent).toContain("Alice");
    expect(card?.textContent).toContain("42 pts");
    expect(card?.querySelector(".winner-card__ribbon")?.textContent).toBe("Champion");
  });

  it("shows tied winners with a plural champions ribbon", () => {
    storeMock = createStoreMock([
      { playerId: "p1", playerName: "Alice", score: 42 },
      { playerId: "p2", playerName: "Bob", score: 42 },
    ]);
    const wrapper = render(ResultsView);
    expect(wrapper.container.querySelector(".winner-card__ribbon")?.textContent).toBe("Champions");
    expect(wrapper.container.querySelector(".winner-card")?.textContent).toContain("Alice");
    expect(wrapper.container.querySelector(".winner-card")?.textContent).toContain("Bob");
  });

  it("crowns nobody after a game where nobody scored", () => {
    storeMock = createStoreMock([
      { playerId: "p1", playerName: "Alice", score: 0 },
      { playerId: "p2", playerName: "Bob", score: 0 },
    ]);
    const wrapper = render(ResultsView);
    expect(wrapper.container.querySelector(".winner-card")?.textContent).toContain("No winner this time");
    expect(Boolean(wrapper.container.querySelector(".winner-card__ribbon"))).toBe(false);
  });

  it("says why a game ended before its last round, and counts the rounds played", () => {
    storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], {
      gameEndReason: "not_enough_players",
      currentRound: 2,
    });
    const wrapper = render(ResultsView);
    expect(wrapper.container.querySelector(".final-results__notice")?.textContent).toBe(
      "Not enough players to keep going",
    );
    expect(wrapper.container.querySelector(".final-stats__item dd")?.textContent).toBe("2");
  });

  it("shows no ending notice after a full game", () => {
    const wrapper = render(ResultsView);
    expect(wrapper.container.querySelector(".final-results__notice")).toBeNull();
  });

  it("shows no ready count in the game-over header", () => {
    const wrapper = render(ResultsView);
    expect(wrapper.container.querySelector(".game-header")?.textContent).not.toMatch(/ready/i);
  });

  it("lists every player in the standings", () => {
    const wrapper = render(ResultsView);
    expect(Array.from(wrapper.container.querySelectorAll(".final-standings__row"))).toHaveLength(2);
  });

  it("shows game stats including drawings and correct guesses", () => {
    storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], {
      drawingHistory: [
        {
          round: 1,
          playerId: "p1",
          name: "Alice",
          color: "#fff",
          drawing: "data:,1",
        },
        {
          round: 2,
          playerId: "p1",
          name: "Alice",
          color: "#fff",
          drawing: "data:,2",
        },
      ],
      totalGuessesMade: 7,
    });
    const wrapper = render(ResultsView);
    const stats = wrapper.container.querySelector(".final-stats")?.textContent;
    expect(stats).toContain("2"); // drawings
    expect(stats).toContain("7"); // correct guesses
    expect(stats).toContain("medium"); // difficulty
  });

  it("translates the difficulty into the player's language", async () => {
    await setLocale("nl");
    try {
      const wrapper = render(ResultsView);
      expect(wrapper.container.querySelector(".final-stats__difficulty")?.textContent).toBe("gemiddeld");
    } finally {
      await setLocale("en");
    }
  });

  it("renders the all-drawings gallery from drawingHistory", () => {
    storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], {
      drawingHistory: [
        {
          round: 1,
          playerId: "p1",
          name: "Alice",
          color: "#fff",
          drawing: "data:,1",
        },
      ],
    });
    const wrapper = render(ResultsView);
    expect(Array.from(wrapper.container.querySelectorAll(".gallery__cell"))).toHaveLength(1);
  });

  describe("crowd favorite", () => {
    const drawing = (playerId: string, name: string, round: number) => ({
      round,
      playerId,
      name,
      color: "#fff",
      drawing: `data:,${playerId}${round}`,
    });
    const drawingHistory = [drawing("p1", "Alice", 1), drawing("p2", "Bob", 1), drawing("p2", "Bob", 2)];
    const favorite = () => render(ResultsView).container.querySelector(".crowd-favorite");

    it("shows the drawing the server named, with its reaction count", () => {
      storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], {
        drawingHistory,
        crowdFavorites: [{ playerId: "p2", round: 2, reactions: 1 }],
      });
      const section = favorite();
      expect(section?.querySelector("h2")?.textContent?.trim()).toBe("Crowd favourite");
      expect(section?.querySelector(".thumb__img")?.getAttribute("src")).toBe("data:,p22");
      expect(section?.textContent).toContain("1 reaction · R2");
    });

    it("shows every tied drawing", () => {
      storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], {
        drawingHistory,
        crowdFavorites: [
          { playerId: "p1", round: 1, reactions: 3 },
          { playerId: "p2", round: 2, reactions: 3 },
        ],
      });
      const section = favorite();
      expect(section?.querySelector("h2")?.textContent?.trim()).toBe("Crowd favourites");
      expect(Array.from(section?.querySelectorAll(".thumb__img") ?? [], (img) => img.getAttribute("src"))).toEqual([
        "data:,p11",
        "data:,p22",
      ]);
    });

    it("is absent when nobody reacted", () => {
      storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], { drawingHistory });
      expect(favorite()).toBeNull();
    });
  });

  it("saves the game sheet for the whole game, without the room code", async () => {
    const files = [new File(["png"], "before-the-ink-dries-2026-12-19.png", { type: "image/png" })];
    renderSheetMock.mockResolvedValueOnce(files);
    const { getByRole } = render(ResultsView);

    await fireEvent.click(getByRole("button", { name: "Save game sheet" }));

    await vi.waitFor(() => expect(saveFilesMock).toHaveBeenCalledWith(files));
    const sheet = renderSheetMock.mock.calls[0]?.[0];
    expect(sheet.standings.map((s: { name: string }) => s.name)).toEqual(["Alice", "Bob"]);
    expect(JSON.stringify(sheet)).not.toContain(storeMock.roomCode);
    await vi.waitFor(() =>
      expect((getByRole("button", { name: "Save game sheet" }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("leaves the round a game ended in out of the sheet", async () => {
    // not_enough_players during round 3's drawing: round 3 was never scored or captured.
    const drawingHistory = [1, 2].map((round) => ({
      round,
      playerId: "p1",
      name: "Alice",
      color: "#fff",
      drawing: "data:,",
    }));
    storeMock = createStoreMock(
      [
        { playerId: "p1", playerName: "Alice", score: 42 },
        { playerId: "p2", playerName: "Bob", score: 21 },
      ],
      { currentRound: 3, lastCapturedRound: 2, drawingHistory, gameEndReason: "not_enough_players" },
    );
    renderSheetMock.mockResolvedValueOnce([]);
    const { getByRole } = render(ResultsView);

    await fireEvent.click(getByRole("button", { name: "Save game sheet" }));

    await vi.waitFor(() => expect(renderSheetMock).toHaveBeenCalled());
    expect(renderSheetMock.mock.calls[0]?.[0].rounds.map((r: { round: number }) => r.round)).toEqual([1, 2]);
  });

  it("keeps the sheet button focusable while the sheet is made, and ignores a second press", async () => {
    let finish: (files: File[]) => void = () => {};
    renderSheetMock.mockReturnValueOnce(
      new Promise<File[]>((resolve) => {
        finish = resolve;
      }),
    );
    const { getByRole } = render(ResultsView);
    const button = getByRole("button", { name: "Save game sheet" }) as HTMLButtonElement;

    await fireEvent.click(button);
    const busy = getByRole("button", { name: "Drawing up the sheet…" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(false);
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    await fireEvent.click(busy);
    expect(renderSheetMock).toHaveBeenCalledOnce();

    finish([]);
    await vi.waitFor(() =>
      expect(getByRole("button", { name: "Save game sheet" }).getAttribute("aria-disabled")).toBe("false"),
    );
  });

  it("asks for a second tap to share when the share sheet was refused after painting", async () => {
    const files = [new File(["png"], "before-the-ink-dries-2026-12-19.png", { type: "image/png" })];
    renderSheetMock.mockResolvedValueOnce(files);
    saveFilesMock.mockResolvedValueOnce("refused").mockResolvedValueOnce("shared");
    const { getByRole } = render(ResultsView);

    await fireEvent.click(getByRole("button", { name: "Save game sheet" }));
    const share = await vi.waitFor(() => getByRole("button", { name: "Share game sheet" }));
    expect(share.getAttribute("aria-disabled")).toBe("false");
    expect(notifyMock).not.toHaveBeenCalled();

    await fireEvent.click(share);
    await vi.waitFor(() => getByRole("button", { name: "Save game sheet" }));
    expect(renderSheetMock).toHaveBeenCalledOnce();
    expect(saveFilesMock.mock.calls).toEqual([[files], [files]]);
  });

  it("drops a sheet waiting to be shared when the view goes away", async () => {
    renderSheetMock.mockResolvedValue([new File(["png"], "sheet.png", { type: "image/png" })]);
    saveFilesMock.mockResolvedValue("refused");
    const first = render(ResultsView);
    await fireEvent.click(first.getByRole("button", { name: "Save game sheet" }));
    await vi.waitFor(() => first.getByRole("button", { name: "Share game sheet" }));
    first.unmount();

    const { getByRole } = render(ResultsView);
    await fireEvent.click(getByRole("button", { name: "Save game sheet" }));
    await vi.waitFor(() => expect(renderSheetMock).toHaveBeenCalledTimes(2));
  });

  it("says so when the game sheet cannot be made", async () => {
    renderSheetMock.mockRejectedValueOnce(new Error("no canvas"));
    const { getByRole } = render(ResultsView);

    await fireEvent.click(getByRole("button", { name: "Save game sheet" }));

    await vi.waitFor(() => expect(notifyMock).toHaveBeenCalledWith(expect.any(Function), "error"));
    expect(notifyMock.mock.calls[0]?.[0]()).toBe("We couldn't make the game sheet. Try again.");
    expect(saveFilesMock).not.toHaveBeenCalled();
  });

  it("plays the winner stinger once on mount", () => {
    render(ResultsView);
    expect(playMock).toHaveBeenCalledWith("winner");
    expect(playMock).toHaveBeenCalledTimes(1);
  });

  it("host play-again starts the rematch with the same settings", async () => {
    const wrapper = render(ResultsView);
    await fireEvent.click(wrapper.getByRole("button", { name: "Play again" }));
    expect(sendMock).toHaveBeenCalledWith(START_GAME);
    expect(storeMock.onRestartGame).not.toHaveBeenCalled();
  });

  it("host back-to-lobby restarts the game", async () => {
    const wrapper = render(ResultsView);
    await fireEvent.click(wrapper.getByRole("button", { name: "Back to lobby" }));
    expect(sendMock).toHaveBeenCalledWith({ type: "restart_game" });
    expect(storeMock.onRestartGame).toHaveBeenCalled();
  });

  it("host play-again counts the other players who are ready", () => {
    storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], {
      readyCount: 2,
      totalPlayers: 4,
    });
    const wrapper = render(ResultsView);
    expect(wrapper.getByRole("button", { name: "Play again (2 of 3 ready)" })).toBeTruthy();
  });

  it("non-hosts get no back-to-lobby button or ready count", () => {
    storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], {
      isHost: false,
      readyCount: 2,
      totalPlayers: 4,
    });
    const wrapper = render(ResultsView);
    expect(wrapper.queryByRole("button", { name: "Back to lobby" })).toBeNull();
    expect(wrapper.getByRole("button", { name: "Ready for next game" })).toBeTruthy();
  });

  it("non-host play-again sends player_ready", async () => {
    storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }], { isHost: false });
    const wrapper = render(ResultsView);
    await fireEvent.click(wrapper.getByRole("button", { name: "Ready for next game" }));
    expect(sendMock).toHaveBeenCalledWith({
      type: "player_ready",
      playerId: "p1",
    });
  });

  it("back-home leaves immediately when no confirmation is needed", async () => {
    // Single player → LeaveRoomDialog leaves without asking.
    storeMock = createStoreMock([{ playerId: "p1", playerName: "Alice", score: 42 }]);
    const wrapper = render(ResultsView);
    await fireEvent.click(wrapper.getByRole("button", { name: "Back home" }));
    expect(storeMock.reset).toHaveBeenCalled();
    expect(pushMock).toHaveBeenCalledWith({ name: "home" });
  });

  it("asks the host before they leave others behind from the header", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(); // jsdom has no modal dialogs
    HTMLDialogElement.prototype.close = vi.fn();
    const wrapper = render(ResultsView);

    await fireEvent.click(wrapper.getByRole("button", { name: "Leave", exact: true }));

    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled();
    expect(storeMock.reset).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });
});
