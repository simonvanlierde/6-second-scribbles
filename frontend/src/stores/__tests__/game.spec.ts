import { beforeEach, describe, expect, it } from "vitest";

import { GAME_SETTINGS } from "@/config/gameConfig";
import type { DrawingReveal, RoundResult } from "@/shared/types";
import { useGameStore } from "@/stores/game.svelte";

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();

  return {
    get length() {
      return values.size;
    },
    clear() {
      values.clear();
    },
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(values.keys())[index] ?? null;
    },
    removeItem(key: string) {
      values.delete(key);
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
}

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  });
  useGameStore().reset();
  useGameStore().setLocalPlayer("", "");
  useGameStore().localPlayerColor = null;
});

// ---------------------------------------------------------------------------
// Player management
// ---------------------------------------------------------------------------

describe("addPlayer", () => {
  it("adds a new player with score 0", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    expect(store.playersList).toHaveLength(1);
    expect(store.playersList[0]).toMatchObject({
      id: "p1",
      name: "Alice",
      score: 0,
    });
  });

  it("ignores duplicate player ids", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p1", "Alice 2");
    expect(store.playersList).toHaveLength(1);
  });

  it("sets hostId to first player when no host is set", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    expect(store.hostId).toBe("p1");
  });

  it("does not override an existing host", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    expect(store.hostId).toBe("p1");
  });
});

describe("removePlayer", () => {
  it("removes an existing player", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    store.removePlayer("p1");
    expect(store.playersList.map((p) => p.id)).toEqual(["p2"]);
  });

  it("is a no-op for unknown player id", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.removePlayer("ghost");
    expect(store.playersList).toHaveLength(1);
  });
});

describe("setPlayers", () => {
  it("replaces the entire player map", () => {
    const store = useGameStore();
    store.addPlayer("stale", "Stale");
    store.setPlayers([
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
    ]);
    expect(store.playersList.map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("preserves scores for existing players", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.onGameComplete({ finalScores: { p1: 42 } });
    store.setPlayers([{ id: "p1", name: "Alice" }]);
    expect(store.playersList[0]?.score).toBe(42);
  });

  it("initialises new players with score 0", () => {
    const store = useGameStore();
    store.setPlayers([{ id: "p2", name: "Bob" }]);
    expect(store.playersList[0]?.score).toBe(0);
  });

  it("uses authoritative scores when the joined roster changes", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.onGameComplete({ finalScores: { p1: 42 } });
    store.setPlayers([
      { id: "p1", name: "Alice", score: 0 },
      { id: "p2", name: "Bob", score: 20 },
    ]);
    expect(store.playersList.map((player) => player.score)).toEqual([0, 20]);
  });
});

// ---------------------------------------------------------------------------
// Computed properties
// ---------------------------------------------------------------------------

describe("canStartGame", () => {
  it("is false with fewer than 2 players", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    expect(store.canStartGame).toBe(false);
  });

  it("is true with 2+ players in lobby phase", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    expect(store.canStartGame).toBe(true);
  });

  it("is false when not in lobby phase", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    store.gamePhase = "drawing";
    expect(store.canStartGame).toBe(false);
  });
});

describe("isHost", () => {
  it("is true when localPlayerId matches hostId", () => {
    const store = useGameStore();
    store.localPlayerId = "p1";
    store.hostId = "p1";
    expect(store.isHost).toBe(true);
  });

  it("is false when localPlayerId does not match hostId", () => {
    const store = useGameStore();
    store.localPlayerId = "p2";
    store.hostId = "p1";
    expect(store.isHost).toBe(false);
  });
});

describe("localPlayer", () => {
  it("returns the player matching localPlayerId", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.localPlayerId = "p1";
    expect(store.localPlayer?.name).toBe("Alice");
  });

  it("returns undefined when localPlayerId has no matching player", () => {
    const store = useGameStore();
    store.localPlayerId = "ghost";
    expect(store.localPlayer).toBeUndefined();
  });
});

describe("player locale state", () => {
  it("tracks the local player locale separately", () => {
    const store = useGameStore();
    store.localPlayerId = "p1";
    store.addPlayer("p1", "Alice");

    store.localPlayerLocale = "fr";

    expect(store.localPlayerLocale).toBe("fr");
  });
});

// ---------------------------------------------------------------------------
// Game flow actions
// ---------------------------------------------------------------------------

describe("onStartGame", () => {
  it("resets scores and round counter", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    store.onGameComplete({ finalScores: { p1: 10, p2: 5 } });
    store.onStartGame({ difficulty: "hard", rounds: 8, drawingTimeLimit: 90, guessingTimeLimit: 60 });
    expect(store.playersList.every((p) => p.score === 0)).toBe(true);
    expect(store.currentRound).toBe(0);
    expect(store.difficulty).toBe("hard");
    expect(store.maxRounds).toBe(8);
    expect(store.drawingTimeLimit).toBe(90);
    expect(store.guessingTimeLimit).toBe(60);
  });

  it("falls back to the default settings for missing fields", () => {
    const store = useGameStore();
    store.onStartGame({ difficulty: null, rounds: null, drawingTimeLimit: null, guessingTimeLimit: null });
    expect(store.gamePhase).toBe("lobby");
    expect(store.difficulty).toBe(GAME_SETTINGS.difficulty.DEFAULT);
    expect(store.maxRounds).toBe(GAME_SETTINGS.rounds.DEFAULT);
    expect(store.drawingTimeLimit).toBe(GAME_SETTINGS.drawingTimeLimitSeconds.DEFAULT);
    expect(store.guessingTimeLimit).toBe(GAME_SETTINGS.guessingTimeLimitSeconds.DEFAULT);
  });
});

describe("onStartRound", () => {
  it("sets phase to drawing and clears strokes", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    store.setReadyStatus(2, 2);
    store.setPlayerDrawing("p1", "data:image/png;base64,old");
    store.applyPartialStroke("p1", { color: "#000", width: 2, points: [0, 0] }, true);
    store.onStartRound({
      round: 1,
      cards: { p1: { category: "Animals", items: ["cat", "dog"] } },
      roundStartTime: 500,
    });
    expect(store.gamePhase).toBe("drawing");
    expect(store.currentStrokes).toHaveLength(0);
    expect(store.currentRound).toBe(1);
    expect(store.roundStartTime).toBe(500);
    expect(store.readyCount).toBe(0);
    expect(store.totalPlayers).toBe(2);
    expect(store.playersList[0]?.drawing).toBeUndefined();
  });

  it("assigns the local player card", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.localPlayerId = "p1";
    const card = { category: "Animals", items: ["dog", "cat"] };
    store.onStartRound({ round: 1, cards: { p1: card } });
    expect(store.localPlayerCard).toEqual(card);
  });

  it("treats a missing round number as round 1", () => {
    const store = useGameStore();
    store.onStartRound({ round: null, cards: {} });
    expect(store.currentRound).toBe(1);
  });
});

describe("onStartGuessing", () => {
  it("resets ready status and stores the server start time", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    store.setReadyStatus(2, 2);

    store.onStartGuessing({ guessingStartTime: 12345, guessTargets: { p1: "p2", p2: "p1" } });

    expect(store.gamePhase).toBe("guessing");
    expect(store.guessingStartTime).toBe(12345);
    expect(store.guessTargets).toEqual({ p1: "p2", p2: "p1" });
    expect(store.readyCount).toBe(0);
    expect(store.totalPlayers).toBe(2);
  });

  it("falls back to the local clock and no targets", () => {
    const store = useGameStore();
    const before = Date.now();
    store.onStartGuessing({ guessingStartTime: null });
    expect(store.guessingStartTime).toBeGreaterThanOrEqual(before);
    expect(store.guessTargets).toEqual({});
  });
});

describe("onRoundComplete", () => {
  it("stores results and scores, captures drawings and shows round results", () => {
    const store = useGameStore();
    store.setPlayers([
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
    ]);
    store.currentRound = 2;
    store.setPlayerDrawing("p1", "data:image/png;base64,A");
    store.setReadyStatus(1, 2);
    const results = [{ playerId: "p1", targetPlayerId: "p2", correctGuesses: 1, totalItems: 3, pointsEarned: 10 }];

    store.onRoundComplete({ results, scores: { p1: 10, p2: 0 }, highlights: null, reveal: revealFor(store) });

    expect(store.gamePhase).toBe("round_results");
    expect(store.lastRoundResults).toEqual(results);
    expect(store.lastHighlights).toBeNull();
    expect(store.players.get("p1")?.score).toBe(10);
    expect(store.drawingHistory.map((d) => [d.round, d.playerId])).toEqual([[2, "p1"]]);
    expect(store.readyCount).toBe(0);
    expect(store.totalPlayers).toBe(2);
  });
});

describe("onGameComplete", () => {
  it("applies final scores, sets phase to final results and resets ready status", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    store.setReadyStatus(2, 2);
    store.onGameComplete({ finalScores: { p1: 30, p2: 20 } });
    expect(store.gamePhase).toBe("final_results");
    expect(store.getFinalScores()[0]?.playerId).toBe("p1");
    expect(store.readyCount).toBe(0);
    expect(store.totalPlayers).toBe(2);
  });
});

describe("game end reason", () => {
  it("keeps why the game ended early until the next game", () => {
    const store = useGameStore();
    store.onGameComplete({ finalScores: { p1: 10 }, reason: "not_enough_players" });
    expect(store.gameEndReason).toBe("not_enough_players");
    store.onRestartGame();
    expect(store.gameEndReason).toBeNull();
    store.onGameComplete({ finalScores: { p1: 10 } });
    expect(store.gameEndReason).toBeNull();
  });
});

describe("crowd favorites", () => {
  const favorites = [{ playerId: "p2", round: 1, reactions: 2 }];

  it("keeps the server's award from game_complete until the next game", () => {
    const store = useGameStore();
    store.onGameComplete({ finalScores: { p1: 10 }, crowdFavorites: favorites });
    expect(store.crowdFavorites).toEqual(favorites);
    store.onRestartGame();
    expect(store.crowdFavorites).toEqual([]);
  });

  it("restores the award from room_state after a reconnect on final results", () => {
    const store = useGameStore();
    const snapshot = { type: "room_state", players: [], hostId: null, difficulty: "medium", maxRounds: 3 };
    store.applyRoomState({ ...snapshot, gamePhase: "final_results", crowdFavorites: favorites } as never);
    expect(store.crowdFavorites).toEqual(favorites);
    store.applyRoomState({ ...snapshot, gamePhase: "lobby" } as never);
    expect(store.crowdFavorites).toEqual([]);
  });
});

describe("onRestartGame", () => {
  it("returns to the lobby and resets round counter and all scores to 0", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.onGameComplete({ finalScores: { p1: 99 } });
    store.currentRound = 3;
    store.gamePhase = "final_results";
    store.onRestartGame();
    expect(store.gamePhase).toBe("lobby");
    expect(store.currentRound).toBe(0);
    expect(store.playersList[0]?.score).toBe(0);
  });
});

describe("applyRoomState", () => {
  const snapshot = {
    type: "room_state",
    players: [{ id: "p1", name: "Alice", color: "var(--avatar-1)", connected: true }],
    hostId: "p1",
    difficulty: "medium",
    maxRounds: 3,
  } as const;

  it.each(["drawing", "final_results"] as const)("restores scores after a fresh reconnect during %s", (gamePhase) => {
    const store = useGameStore();
    store.applyRoomState({
      ...snapshot,
      gamePhase,
      players: [
        { id: "p1", name: "Alice", score: 30 },
        { id: "p2", name: "Bob", score: 10 },
      ],
    } as never);

    expect(store.getFinalScores().map((player) => player.score)).toEqual([30, 10]);
  });

  it("hydrates the phase with the server's ready counters", () => {
    const store = useGameStore();
    store.applyRoomState({ ...snapshot, gamePhase: "guessing", readyCount: 1, totalPlayers: 4 } as never);
    expect(store.gamePhase).toBe("guessing");
    expect(store.readyCount).toBe(1);
    expect(store.totalPlayers).toBe(4);
  });

  it("keeps the current counters when the snapshot omits them", () => {
    const store = useGameStore();
    store.setReadyStatus(2, 3);
    store.applyRoomState({ ...snapshot, gamePhase: "drawing" } as never);
    expect(store.gamePhase).toBe("drawing");
    expect(store.readyCount).toBe(2);
    expect(store.totalPlayers).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

describe("getFinalScores", () => {
  it("returns players sorted by score descending", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.addPlayer("p2", "Bob");
    store.addPlayer("p3", "Carol");
    store.onGameComplete({ finalScores: { p1: 10, p2: 30, p3: 20 } });
    const scores = store.getFinalScores();
    expect(scores.map((s) => s.playerId)).toEqual(["p2", "p3", "p1"]);
  });
});

// ---------------------------------------------------------------------------
// Drawing history (end-of-game gallery)
// ---------------------------------------------------------------------------

/** The server's reveal: one entry per card, named and coloured by the server. */
function revealFor(store: ReturnType<typeof useGameStore>): DrawingReveal[] {
  return [...store.players.values()].map((p) => ({
    playerId: p.id,
    name: p.name,
    color: p.color,
    category: "",
    items: [],
    guesserId: null,
    guesses: [],
  }));
}

function completeRound(store: ReturnType<typeof useGameStore>, round: number, results: RoundResult[] = []) {
  store.currentRound = round;
  store.onRoundComplete({ results, scores: {}, reveal: revealFor(store) });
}

describe("onRoundComplete drawing history", () => {
  it("snapshots one entry per player that submitted a drawing", () => {
    const store = useGameStore();
    store.setPlayers([
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
      { id: "p3", name: "Carol" },
    ]);
    store.setPlayerDrawing("p1", "data:image/png;base64,AAA");
    store.setPlayerDrawing("p2", "data:image/png;base64,BBB");
    // p3 never drew.

    completeRound(store, 1);

    expect(store.drawingHistory).toHaveLength(2);
    expect(store.drawingHistory.map((d) => d.playerId)).toEqual(["p1", "p2"]);
    expect(store.drawingHistory[0]).toMatchObject({
      round: 1,
      name: "Alice",
      drawing: "data:image/png;base64,AAA",
    });
    expect(store.drawingHistory[0]?.color).toBeTruthy();
  });

  it("keeps each drawing's prompt and guesses from round_complete", () => {
    const store = useGameStore();
    store.setPlayers([{ id: "p1", name: "Alice" }]);
    store.setPlayerDrawing("p1", "data:image/png;base64,AAA");
    store.currentRound = 1;
    const reveal = {
      playerId: "p1",
      name: "Alice",
      color: "var(--avatar-1)",
      category: "Kitchen",
      items: [],
      guesserId: "p2",
      guesses: [{ text: "pan", matched: false }],
    };

    store.onRoundComplete({ results: [], scores: {}, reveal: [reveal] });

    expect(store.lastReveal).toEqual([reveal]);
    expect(store.drawingHistory[0]).toMatchObject({ ...reveal, round: 1, name: "Alice" });
  });

  it("keeps a drawer who left before the round ended, named by the server", () => {
    const store = useGameStore();
    store.setPlayers([
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
    ]);
    store.onStartRound({ round: 1, cards: {} });
    store.setPlayerDrawing("p1", "data:image/png;base64,AAA");
    store.setPlayerDrawing("p2", "data:image/png;base64,BBB");
    const reveal = revealFor(store);

    store.removePlayer("p1");
    store.onRoundComplete({ results: [], scores: {}, reveal });

    expect(store.drawingHistory.map((d) => [d.playerId, d.name, d.drawing])).toEqual([
      ["p1", "Alice", "data:image/png;base64,AAA"],
      ["p2", "Bob", "data:image/png;base64,BBB"],
    ]);
  });

  it("lists a leaver's drawing from the snapshot after a reconnect mid-round", () => {
    const store = useGameStore();
    store.applyRoomState({
      type: "room_state",
      players: [{ id: "p2", name: "Bob" }],
      hostId: "p2",
      difficulty: "medium",
      maxRounds: 3,
      gamePhase: "guessing",
      currentRound: 1,
      drawings: { p1: "data:image/png;base64,AAA", p2: "data:image/png;base64,BBB" },
    } as never);

    store.onRoundComplete({
      results: [],
      scores: {},
      reveal: revealFor(store).flatMap((bob) => [bob, { ...bob, playerId: "p1", name: "Alice" }]),
    });

    expect(store.drawingHistory.map((d) => [d.playerId, d.name])).toEqual([
      ["p2", "Bob"],
      ["p1", "Alice"],
    ]);
  });

  it("accumulates across rounds with the correct round number", () => {
    const store = useGameStore();
    store.setPlayers([{ id: "p1", name: "Alice" }]);
    store.setPlayerDrawing("p1", "data:image/png;base64,R1");
    completeRound(store, 1);
    store.setPlayerDrawing("p1", "data:image/png;base64,R2");
    completeRound(store, 2);

    expect(store.drawingHistory.map((d) => d.round)).toEqual([1, 2]);
    expect(store.drawingHistory.map((d) => d.drawing)).toEqual([
      "data:image/png;base64,R1",
      "data:image/png;base64,R2",
    ]);
  });

  it("folds the round's correct guesses into totalGuessesMade", () => {
    const store = useGameStore();
    store.setPlayers([{ id: "p1", name: "Alice" }]);
    completeRound(store, 1, [
      {
        playerId: "p1",
        targetPlayerId: "p2",
        correctGuesses: 3,
        totalItems: 5,
        pointsEarned: 30,
      },
      {
        playerId: "p2",
        targetPlayerId: "p1",
        correctGuesses: 2,
        totalItems: 5,
        pointsEarned: 20,
      },
    ]);

    expect(store.totalGuessesMade).toBe(5);
  });

  it("is cleared by onRestartGame and reset", () => {
    const store = useGameStore();
    store.setPlayers([{ id: "p1", name: "Alice" }]);
    store.setPlayerDrawing("p1", "data:image/png;base64,AAA");
    completeRound(store, 1, [
      {
        playerId: "p1",
        targetPlayerId: "p2",
        correctGuesses: 1,
        totalItems: 2,
        pointsEarned: 10,
      },
    ]);

    store.onRestartGame();
    expect(store.drawingHistory).toHaveLength(0);
    expect(store.totalGuessesMade).toBe(0);

    store.setPlayerDrawing("p1", "data:image/png;base64,BBB");
    completeRound(store, 2);
    store.reset();
    expect(store.drawingHistory).toHaveLength(0);
    expect(store.totalGuessesMade).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Kick votes
// ---------------------------------------------------------------------------

describe("kick votes", () => {
  it("startKickVote adds a vote entry", () => {
    const store = useGameStore();
    const vote = {
      currentVotes: 1,
      requiredVotes: 2,
      expiresAt: Date.now() + 30_000,
    };
    store.startKickVote("p2", vote);
    expect(store.kickVotes.get("p2")).toEqual(vote);
  });

  it("updateKickVote updates an existing vote", () => {
    const store = useGameStore();
    store.startKickVote("p2", {
      currentVotes: 1,
      requiredVotes: 2,
      expiresAt: 0,
    });
    store.updateKickVote("p2", { currentVotes: 2, requiredVotes: 2 });
    expect(store.kickVotes.get("p2")?.currentVotes).toBe(2);
  });

  it("updateKickVote is a no-op for unknown target", () => {
    const store = useGameStore();
    store.updateKickVote("ghost", { currentVotes: 1, requiredVotes: 2 });
    expect(store.kickVotes.size).toBe(0);
  });

  it("removeKickVote deletes the entry", () => {
    const store = useGameStore();
    store.startKickVote("p2", {
      currentVotes: 1,
      requiredVotes: 2,
      expiresAt: 0,
    });
    store.removeKickVote("p2");
    expect(store.kickVotes.has("p2")).toBe(false);
  });

  it("removeKickVote is a no-op for unknown target", () => {
    const store = useGameStore();
    store.startKickVote("p2", {
      currentVotes: 1,
      requiredVotes: 2,
      expiresAt: 0,
    });
    store.removeKickVote("ghost");
    expect(store.kickVotes.size).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// applyPartialStroke()
// ---------------------------------------------------------------------------

describe("applyPartialStroke", () => {
  it("appends delta fragments to the same stroke and starts a new one on strokeStart", () => {
    const store = useGameStore();
    store.applyPartialStroke("p1", { color: "#000", width: 2, points: [0, 0] }, true);
    store.applyPartialStroke("p1", { color: "#000", width: 2, points: [1, 1] }, false);
    // One stroke, points appended (no per-fragment stroke growth).
    expect(store.currentStrokes).toHaveLength(1);
    expect(store.currentStrokes[0]?.points).toEqual([0, 0, 1, 1]);

    store.applyPartialStroke("p1", { color: "#000", width: 2, points: [2, 2] }, true);
    expect(store.currentStrokes).toHaveLength(2);
  });

  it("keeps each player's in-progress stroke separate", () => {
    const store = useGameStore();
    store.applyPartialStroke("p1", { color: "#000", width: 2, points: [0, 0] }, true);
    store.applyPartialStroke("p2", { color: "#f00", width: 3, points: [5, 5] }, true);
    store.applyPartialStroke("p1", { color: "#000", width: 2, points: [1, 1] }, false);
    expect(store.currentStrokes).toHaveLength(2);
    expect(store.currentStrokes[0]?.points).toEqual([0, 0, 1, 1]);
    expect(store.currentStrokes[1]?.points).toEqual([5, 5]);
  });
});

// ---------------------------------------------------------------------------
// reset()
// ---------------------------------------------------------------------------

describe("reset", () => {
  it("restores all state to defaults", () => {
    const store = useGameStore();
    store.addPlayer("p1", "Alice");
    store.gamePhase = "drawing";
    store.hostId = "p1";
    store.roomCode = "ABCDEF";
    store.applyPartialStroke("p1", { color: "#f00", width: 3, points: [] }, true);
    store.reset();

    expect(store.playersList).toHaveLength(0);
    expect(store.gamePhase).toBe("lobby");
    expect(store.hostId).toBeNull();
    expect(store.roomCode).toBe("");
    expect(store.currentStrokes).toHaveLength(0);
    expect(store.currentRound).toBe(0);
    expect(store.maxRounds).toBe(GAME_SETTINGS.rounds.DEFAULT);
    expect(store.difficulty).toBe(GAME_SETTINGS.difficulty.DEFAULT);
  });
});

describe("player presence", () => {
  it("defaults players to connected and keeps a disconnected player in the roster", () => {
    const store = useGameStore();
    store.setPlayers([
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
    ]);
    expect(store.players.get("p1")?.connected).toBe(true);

    store.setPlayerConnected("p2", false);
    expect(store.players.get("p2")?.connected).toBe(false);
    expect(store.playersList).toHaveLength(2);

    store.setPlayerConnected("p2", true);
    expect(store.players.get("p2")?.connected).toBe(true);
  });

  it("preserves connection state across a setPlayers refresh that omits it", () => {
    const store = useGameStore();
    store.setPlayers([{ id: "p1", name: "Alice" }]);
    store.setPlayerConnected("p1", false);

    store.setPlayers([{ id: "p1", name: "Alice" }]);
    expect(store.players.get("p1")?.connected).toBe(false);

    store.setPlayers([{ id: "p1", name: "Alice", connected: true }]);
    expect(store.players.get("p1")?.connected).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// room_state is authoritative for round state
// ---------------------------------------------------------------------------

describe("applyRoomState round state", () => {
  type Store = ReturnType<typeof useGameStore>;
  const snapshot = (fields: Record<string, unknown>) =>
    ({
      type: "room_state",
      hostId: "p1",
      difficulty: "medium",
      maxRounds: 3,
      players: [
        { id: "p1", name: "Alice", color: "var(--avatar-1)", connected: true },
        { id: "p2", name: "Bob", color: "var(--avatar-1)", connected: true },
      ],
      ...fields,
    }) as never;
  const card = (category: string) => ({ category, items: ["x"] });
  const gallery = (...rounds: number[]) =>
    rounds.map((round) => ({
      round,
      playerId: "p2",
      name: "Bob",
      color: "var(--avatar-1)",
      drawing: `data:r${round}`,
    }));
  const reveal = { playerId: "p2", category: "Kitchen", guesserId: "p1", guesses: [{ text: "whisk", matched: true }] };
  const result = { playerId: "p1", targetPlayerId: "p2", correctGuesses: 1, totalItems: 2, pointsEarned: 10 };

  it.each<{ name: string; first: Record<string, unknown>; next: Record<string, unknown>; check: (s: Store) => void }>([
    {
      name: "a missed start_round drops the other player's previous drawing",
      first: { gamePhase: "guessing", currentRound: 1, drawings: { p2: "data:r1" } },
      next: { gamePhase: "guessing", currentRound: 2, drawings: {} },
      check: (s) => expect(s.players.get("p2")?.drawing).toBeUndefined(),
    },
    {
      name: "a snapshot that carries a drawing replaces it",
      first: { gamePhase: "guessing", currentRound: 1, drawings: { p2: "data:r1" } },
      next: { gamePhase: "guessing", currentRound: 2, drawings: { p2: "data:r2" } },
      check: (s) => expect(s.players.get("p2")?.drawing).toBe("data:r2"),
    },
    {
      name: "a missed start_round drops our own previous drawing and card",
      first: { gamePhase: "drawing", currentRound: 1, drawings: { p1: "data:own1" }, card: card("A") },
      next: { gamePhase: "drawing", currentRound: 2, drawings: {}, card: null },
      check: (s) => {
        expect(s.players.get("p1")?.drawing).toBeUndefined();
        expect(s.localPlayerCard).toBeUndefined();
      },
    },
    {
      name: "our own drawing and card survive a snapshot of the same drawing round that lacks them",
      first: { gamePhase: "drawing", currentRound: 2, drawings: { p1: "data:own2" }, card: card("A") },
      next: { gamePhase: "drawing", currentRound: 2, drawings: {}, card: null },
      check: (s) => {
        expect(s.players.get("p1")?.drawing).toBe("data:own2");
        expect(s.localPlayerCard?.category).toBe("A");
      },
    },
    {
      name: "a card-less snapshot after the drawing phase clears the card",
      first: { gamePhase: "drawing", currentRound: 1, card: card("A") },
      next: { gamePhase: "round_results", currentRound: 1, card: null },
      check: (s) => expect(s.localPlayerCard).toBeUndefined(),
    },
    {
      name: "a snapshot card replaces ours",
      first: { gamePhase: "drawing", currentRound: 1, card: card("A") },
      next: { gamePhase: "drawing", currentRound: 2, card: card("B") },
      check: (s) => expect(s.localPlayerCard?.category).toBe("B"),
    },
    {
      name: "a missed round_complete adds the round to the gallery",
      first: { gamePhase: "round_results", currentRound: 1, drawingHistory: gallery(1) },
      next: { gamePhase: "final_results", currentRound: 2, drawingHistory: gallery(1, 2) },
      check: (s) => expect(s.drawingHistory.map((e) => e.round)).toEqual([1, 2]),
    },
    {
      name: "a missed restart drops the earlier game's gallery",
      first: { gamePhase: "final_results", currentRound: 2, drawingHistory: gallery(1, 2) },
      next: { gamePhase: "drawing", currentRound: 1, drawingHistory: [] },
      check: (s) => expect(s.drawingHistory).toEqual([]),
    },
    {
      name: "an empty server gallery mid-game (a restarted server) keeps ours",
      first: { gamePhase: "round_results", currentRound: 1, drawingHistory: gallery(1) },
      next: { gamePhase: "drawing", currentRound: 2, drawingHistory: [] },
      check: (s) => expect(s.drawingHistory.map((e) => e.round)).toEqual([1]),
    },
    {
      name: "a reconnect during round results restores the results and the reveal",
      first: { gamePhase: "guessing", currentRound: 1 },
      next: {
        gamePhase: "round_results",
        currentRound: 1,
        roundComplete: { type: "round_complete", results: [result], scores: {}, highlights: null, reveal: [reveal] },
      },
      check: (s) => {
        expect(s.lastRoundResults).toEqual([result]);
        expect(s.lastReveal).toEqual([reveal]);
      },
    },
    {
      name: "a reconnect during a paused round results restores the pause and its deadline",
      first: { gamePhase: "guessing", currentRound: 1 },
      next: {
        gamePhase: "round_results",
        currentRound: 1,
        resultsTimer: { type: "results_timer", startTime: 1_000, seconds: 120, held: true },
      },
      check: (s) => expect(s.resultsTimer).toMatchObject({ startTime: 1_000, seconds: 120, held: true }),
    },
    {
      name: "leaving round results drops the results deadline",
      first: {
        gamePhase: "round_results",
        currentRound: 1,
        resultsTimer: { type: "results_timer", startTime: 1_000, seconds: 15, held: false },
      },
      next: { gamePhase: "drawing", currentRound: 2 },
      check: (s) => expect(s.resultsTimer).toBeNull(),
    },
    {
      name: "the gallery keeps each drawing's prompt and guesses",
      first: { gamePhase: "lobby", currentRound: 0 },
      next: { gamePhase: "final_results", currentRound: 1, drawingHistory: [{ ...gallery(1)[0], ...reveal }] },
      check: (s) => expect(s.drawingHistory[0]).toMatchObject({ category: "Kitchen", guesses: reveal.guesses }),
    },
    {
      name: "a lobby snapshot replaces the lobby doodle",
      first: { gamePhase: "lobby", currentRound: 0, lobbyStrokes: [{ color: "#000", width: 4, points: [0, 0, 1, 1] }] },
      next: { gamePhase: "lobby", currentRound: 0, lobbyStrokes: [] },
      check: (s) => expect(s.currentStrokes).toEqual([]),
    },
    {
      name: "a missed game start drops the lobby doodle",
      first: { gamePhase: "lobby", currentRound: 0, lobbyStrokes: [{ color: "#000", width: 4, points: [0, 0, 1, 1] }] },
      next: { gamePhase: "drawing", currentRound: 1, lobbyStrokes: [] },
      check: (s) => expect(s.currentStrokes).toEqual([]),
    },
  ])("$name", ({ first, next, check }) => {
    const store = useGameStore();
    store.localPlayerId = "p1";
    store.applyRoomState(snapshot(first));
    store.applyRoomState(snapshot(next));
    check(store);
  });

  it("a missed restart also resets the guess total", () => {
    const store = useGameStore();
    store.localPlayerId = "p1";
    store.setPlayers([{ id: "p1", name: "Alice" }]);
    completeRound(store, 1, [
      { playerId: "p1", targetPlayerId: "p2", correctGuesses: 2, totalItems: 5, pointsEarned: 20 },
    ]);
    store.applyRoomState(snapshot({ gamePhase: "lobby", currentRound: 0 }));
    expect(store.totalGuessesMade).toBe(0);
  });
});

describe("reset", () => {
  it("keeps the player's chosen language", () => {
    const store = useGameStore();
    const chosen = store.localPlayerLocale === "nl" ? "fr" : "nl";
    store.localPlayerLocale = chosen;
    store.reset();
    expect(store.localPlayerLocale).toBe(chosen);
  });
});
