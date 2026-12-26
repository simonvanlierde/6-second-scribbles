import { SvelteMap } from "svelte/reactivity";

import { AVATAR_COLORS, type AvatarColor } from "@/composables/useAvatar";
import { LOBBY_MAX_POINTS, LOBBY_MAX_STROKE_POINTS, LOBBY_MAX_STROKES } from "@/config/drawing";
import { GAME_SETTINGS, STORAGE_KEYS } from "@/config/gameConfig";
import type { ServerEventOf } from "@/generated/protocol";
import { getBrowserLocale } from "@/shared/locales";
import type {
  Card,
  CrowdFavorite,
  Difficulty,
  DrawingReveal,
  DrawStroke,
  GalleryDrawing,
  GamePhase,
  KickVote,
  Player,
  RoundHighlights,
  RoundResult,
} from "@/shared/types";

type ResultsTimer = Omit<ServerEventOf<"results_timer">, "type">;

// Methods use `this`: call them on the store (`store.x()`), never pass them unbound.
class GameStore {
  // --- Drawing ---
  // Raw, so Svelte does not walk every point of the doodle on each fragment;
  // strokesVersion counts the changes made inside it.
  currentStrokes = $state.raw<DrawStroke[]>([]);
  strokesVersion = $state(0);
  localPadVisible = $state(true);
  roomPadVisible = $state(true);
  // Each player's in-progress stroke, so delta fragments append to it instead of
  // creating a new entry per frame (the source of the old O(n^2) growth).
  #partialStroke = new Map<string, DrawStroke>();
  // Points across currentStrokes, kept as they change, for the doodle cap.
  #strokePoints = 0;

  // --- Player identity ---
  localPlayerId = $state("");
  localPlayerName = $state("");
  localPlayerLocale = $state(getBrowserLocale());
  // Null until the player picks one in settings; until then the server picks a
  // colour nobody else in the room has.
  localPlayerColor = $state<AvatarColor | null>(null);
  isSpectatorMode = $state(false);

  // --- Room & players ---
  roomCode = $state("");
  // True once the server's authoritative room_state has been applied for the
  // current connection. Gates game views so we never render stale, non-synced
  // state after a reload/reconnect.
  hydrated = $state(false);
  // Counts those snapshots: a send that failed on a dead socket waits for the
  // next one, which tells it whether the round it belongs to is still running.
  hydrations = $state(0);
  players = $state<Map<string, Player>>(new SvelteMap());
  hostId = $state<string | null>(null);
  kickVotes = $state<Map<string, KickVote>>(new SvelteMap());

  // --- Game flow ---
  gamePhase = $state<GamePhase>("lobby");
  currentRound = $state(0);
  maxRounds = $state<number>(GAME_SETTINGS.rounds.DEFAULT);
  difficulty = $state<Difficulty>(GAME_SETTINGS.difficulty.DEFAULT);
  drawingTimeLimit = $state<number>(GAME_SETTINGS.drawingTimeLimitSeconds.DEFAULT);
  guessingTimeLimit = $state<number>(GAME_SETTINGS.guessingTimeLimitSeconds.DEFAULT);
  roundStartTime = $state<number | undefined>(undefined);
  // Server clock minus client clock (ms), from the last room_state. Round start
  // times are server timestamps, so timers compare them against serverNow().
  serverClockOffset = $state(0);
  guessingStartTime = $state<number | undefined>(undefined);
  guessTargets = $state<Record<string, string>>({});
  localPlayerCard = $state<Card | undefined>();
  lastRoundResults = $state<RoundResult[]>([]);
  lastHighlights = $state<RoundHighlights | null>(null);
  lastReveal = $state<DrawingReveal[]>([]);
  // When the server ends the round results, and whether the host is holding them.
  resultsTimer = $state<ResultsTimer | null>(null);
  // Session-only accumulators for the end-of-game gallery + stats. Not persisted
  // (base64 PNGs are large) — rebuilt round-by-round as each round completes.
  drawingHistory = $state<GalleryDrawing[]>([]);
  totalGuessesMade = $state(0);
  // Why the server ended the game before its last round (null when every round was played).
  gameEndReason = $state<ServerEventOf<"game_complete">["reason"]>(null);
  // The server's crowd-favorite award for the finished game; empty until then.
  crowdFavorites = $state<CrowdFavorite[]>([]);
  // Highest round already folded into the gallery/stats. Rounds arrive in order,
  // so this dedupes a resent round_complete even for a round that produced no
  // drawings (where drawingHistory alone would stay empty and re-count).
  lastCapturedRound = $state(0);
  // This round's drawings by players who left it, for its gallery entries on round_complete.
  #departedDrawings = new Map<string, string>();
  readyCount = $state(0);
  totalPlayers = $state(0);

  // --- Room settings ---
  defaultLocale = $state("en");
  // Matches the server: a new room is private until the host opens it to Quick play.
  isPrivateRoom = $state(true);

  // --- Computed ---
  localPlayer = $derived(this.players.get(this.localPlayerId));
  // The local player's avatar colour: the one the room assigned (what everyone else sees),
  // else the picked one, else the one an empty room gives first.
  localAvatarColor = $derived(
    // The server only assigns colour tokens, so a room colour is an AvatarColor.
    (this.localPlayer?.color as AvatarColor | undefined) ?? this.localPlayerColor ?? AVATAR_COLORS[0],
  );
  // The name the room shows for the local player ("Sam 2", cleaned), else the typed one, which
  // stays in localPlayerName so the next join sends it again.
  localDisplayName = $derived(this.localPlayer?.name || this.localPlayerName);
  playersList = $derived(Array.from(this.players.values()));
  canStartGame = $derived(this.players.size >= 2 && this.gamePhase === "lobby");
  isHost = $derived(this.hostId === this.localPlayerId);

  // --- Drawing ---
  /** Drop the oldest strokes past the server's caps, as the server does, and forget their owners. */
  #trimStrokes() {
    let drop = 0;
    const strokes = this.currentStrokes;
    while (
      drop < strokes.length - 1 &&
      (strokes.length - drop > LOBBY_MAX_STROKES || this.#strokePoints > LOBBY_MAX_POINTS)
    ) {
      this.#strokePoints -= (strokes[drop]?.points.length ?? 0) / 2;
      drop++;
    }
    if (drop === 0) return;
    const dropped = new Set(strokes.slice(0, drop));
    this.currentStrokes = strokes.slice(drop);
    for (const [playerId, stroke] of this.#partialStroke) if (dropped.has(stroke)) this.#partialStroke.delete(playerId);
  }

  // Prior/completed strokes are hydrated from room_state.lobbyStrokes on join
  // (the server reconstructs them from these same partials). A stroke still in
  // progress exactly at join time may restart on its next fragment — a one-stroke
  // seam, not a permanent gap.
  /** Add a fragment to the player's stroke; returns that stroke. */
  applyPartialStroke(playerId: string, stroke: DrawStroke, isStart: boolean): DrawStroke {
    let target = this.#partialStroke.get(playerId);
    if (isStart || !target) {
      target = { color: stroke.color, width: stroke.width, points: [] };
      this.currentStrokes.push(target);
      this.#partialStroke.set(playerId, target);
    }
    // The server caps points per stroke, so a stroke never grows without end.
    const room = Math.max(0, LOBBY_MAX_STROKE_POINTS - target.points.length / 2);
    const added = stroke.points.slice(0, room * 2);
    target.points.push(...added);
    this.#strokePoints += added.length / 2;
    this.#trimStrokes();
    this.strokesVersion++;
    return target;
  }

  /** Whether `stroke` is a player's latest one, which further fragments may extend. */
  isLatestStroke(stroke: DrawStroke): boolean {
    for (const latest of this.#partialStroke.values()) if (latest === stroke) return true;
    return false;
  }

  clearStrokes() {
    this.currentStrokes = [];
    this.#partialStroke.clear();
    this.#strokePoints = 0;
    this.strokesVersion++;
  }

  // --- Player identity ---
  setLocalPlayer(id: string, name: string) {
    this.localPlayerId = id;
    this.localPlayerName = name;
  }

  setLocalPlayerColor(color: AvatarColor) {
    if (!AVATAR_COLORS.includes(color)) return;
    this.localPlayerColor = color;
  }

  // --- Room & players ---
  addPlayer(id: string, name: string) {
    if (!this.players.has(id)) {
      const player = $state({ id, name, score: 0, color: AVATAR_COLORS[0], connected: true });
      this.players.set(id, player);
    }
    if (this.players.size === 1 && !this.hostId) {
      this.hostId = id;
    }
  }

  setPlayers(
    nextPlayers: Array<{
      id: string;
      name: string;
      score?: number;
      color?: string | null;
      connected?: boolean;
    }>,
  ) {
    const next = new SvelteMap<string, Player>();
    for (const incoming of nextPlayers) {
      const existing = this.players.get(incoming.id);
      const player = $state<Player>({
        id: incoming.id,
        name: incoming.name,
        score: incoming.score ?? existing?.score ?? 0,
        // The server always sends one; callers in tests may leave it out.
        color: incoming.color ?? existing?.color ?? AVATAR_COLORS[0],
        currentCard: existing?.currentCard,
        drawing: existing?.drawing,
        connected: incoming.connected ?? existing?.connected ?? true,
      });
      next.set(incoming.id, player);
    }
    this.players = next;
    if (this.players.size === 1 && !this.hostId) {
      this.hostId = nextPlayers[0]?.id ?? null;
    }
  }

  removePlayer(id: string) {
    const drawing = this.players.get(id)?.drawing;
    if (drawing) this.#departedDrawings.set(id, drawing);
    // Replace the map to publish the changed roster.
    if (this.players.has(id)) {
      const next = new SvelteMap(this.players);
      next.delete(id);
      this.players = next;
    }
  }

  // --- Kick votes ---
  startKickVote(targetPlayerId: string, vote: KickVote) {
    const reactiveVote = $state({ ...vote });
    this.kickVotes.set(targetPlayerId, reactiveVote);
  }

  updateKickVote(targetPlayerId: string, data: Pick<KickVote, "currentVotes" | "requiredVotes">) {
    const existing = this.kickVotes.get(targetPlayerId);
    if (existing) {
      existing.currentVotes = data.currentVotes;
      existing.requiredVotes = data.requiredVotes;
    }
  }

  removeKickVote(targetPlayerId: string) {
    this.kickVotes.delete(targetPlayerId);
  }

  // --- Game flow ---
  // One action per server event that moves the game along, named after the
  // event. The connection handlers only route to these.

  // Every phase change except the return to the lobby opens a fresh ready
  // count. room_state hydration passes the server's counters instead, so live
  // events and reconnects set the phase through the same path.
  #enterPhase(phase: GamePhase, ready = 0, total = this.players.size) {
    this.gamePhase = phase;
    this.readyCount = ready;
    this.totalPlayers = total;
  }

  onStartGame(
    event: Pick<ServerEventOf<"start_game">, "difficulty" | "rounds" | "drawingTimeLimit" | "guessingTimeLimit">,
  ) {
    this.difficulty = event.difficulty || GAME_SETTINGS.difficulty.DEFAULT;
    this.maxRounds = event.rounds || GAME_SETTINGS.rounds.DEFAULT;
    this.drawingTimeLimit = event.drawingTimeLimit || GAME_SETTINGS.drawingTimeLimitSeconds.DEFAULT;
    this.guessingTimeLimit = event.guessingTimeLimit || GAME_SETTINGS.guessingTimeLimitSeconds.DEFAULT;
    this.onRestartGame();
  }

  onStartRound(event: { round?: number | null; cards: Record<string, Card>; roundStartTime?: number }) {
    this.roundStartTime = event.roundStartTime;
    this.currentRound = event.round ?? 1;
    this.#enterPhase("drawing");
    this.guessingStartTime = undefined;
    this.guessTargets = {};
    this.clearStrokes();
    this.localPlayerCard = undefined;
    this.#departedDrawings.clear();
    for (const [playerId, player] of this.players) {
      player.currentCard = event.cards[playerId];
      player.drawing = undefined;
      if (playerId === this.localPlayerId) {
        this.localPlayerCard = event.cards[playerId];
      }
    }
  }

  serverNow() {
    return Date.now() + this.serverClockOffset;
  }

  onStartGuessing(event: Pick<ServerEventOf<"start_guessing">, "guessingStartTime" | "guessTargets">) {
    this.#enterPhase("guessing");
    this.guessingStartTime = event.guessingStartTime ?? this.serverNow();
    this.guessTargets = event.guessTargets ?? {};
  }

  onRoundComplete(event: {
    results: RoundResult[];
    scores: Record<string, number>;
    highlights?: RoundHighlights | null;
    reveal?: DrawingReveal[];
  }) {
    this.lastRoundResults = event.results;
    this.lastHighlights = event.highlights ?? null;
    this.lastReveal = event.reveal ?? [];
    this.#updateScores(event.scores);
    // Snapshot this round's drawings for the end-of-game gallery before the
    // next start_round clears them. currentRound still names the finished round.
    this.#captureRoundDrawings(this.currentRound);
    this.#enterPhase("round_results");
    // The server sends results_timer next, then start_round or game_complete at its deadline.
    this.resultsTimer = null;
  }

  onResultsTimer(event: ResultsTimer) {
    this.resultsTimer = { startTime: event.startTime, seconds: event.seconds, held: event.held };
  }

  onGameComplete(
    event: Pick<ServerEventOf<"game_complete">, "finalScores"> &
      Partial<Pick<ServerEventOf<"game_complete">, "reason" | "crowdFavorites">>,
  ) {
    this.#updateScores(event.finalScores);
    this.gameEndReason = event.reason ?? null;
    this.crowdFavorites = event.crowdFavorites ?? [];
    this.#enterPhase("final_results");
  }

  // Also applied optimistically by the host when it sends restart_game.
  onRestartGame() {
    this.currentRound = 0;
    this.gamePhase = "lobby";
    for (const p of this.players.values()) p.score = 0;
    this.drawingHistory = [];
    this.totalGuessesMade = 0;
    this.gameEndReason = null;
    this.crowdFavorites = [];
    this.lastCapturedRound = 0;
  }

  /** The start_game event for the room's stored settings. */
  startGameEvent() {
    const { difficulty, maxRounds: rounds, drawingTimeLimit, guessingTimeLimit } = this;
    return { type: "start_game", difficulty, rounds, drawingTimeLimit, guessingTimeLimit } as const;
  }

  setReadyStatus(ready: number, total: number) {
    this.readyCount = ready;
    this.totalPlayers = total;
  }

  /**
   * Snapshot the round's drawings into the gallery and fold its correct-guess
   * count into the running total. Called on round_complete while players still
   * hold this round's `.drawing` (startRound clears them on the next round).
   * Builds the entries the server keeps for room_state: one per revealed card
   * with a drawing, named by the reveal, so a drawer who left is listed too.
   */
  #captureRoundDrawings(round: number) {
    // Idempotent: a resent/duplicate round_complete must not double-list
    // drawings in the gallery or double-count guesses in the running total.
    if (round <= this.lastCapturedRound) return;
    this.lastCapturedRound = round;
    for (const entry of this.lastReveal) {
      const drawing = this.players.get(entry.playerId)?.drawing ?? this.#departedDrawings.get(entry.playerId);
      if (drawing) this.drawingHistory.push({ ...entry, round, drawing });
    }
    for (const result of this.lastRoundResults) {
      this.totalGuessesMade += result.correctGuesses;
    }
  }

  #updateScores(scores: Record<string, number>) {
    for (const [playerId, score] of Object.entries(scores)) {
      const player = this.players.get(playerId);
      if (player) {
        player.score = score;
      }
    }
  }

  getFinalScores() {
    return this.playersList
      .map((p) => ({ playerId: p.id, playerName: p.name, score: p.score, color: p.color }))
      .sort((a, b) => b.score - a.score);
  }

  // --- Room settings ---
  applySettingsUpdate(
    settings: Pick<
      ServerEventOf<"settings_update">,
      "difficulty" | "rounds" | "drawingTimeLimit" | "guessingTimeLimit"
    >,
  ) {
    if (settings.difficulty) this.difficulty = settings.difficulty;
    if (settings.rounds !== null && settings.rounds !== undefined) this.maxRounds = settings.rounds;
    if (settings.drawingTimeLimit !== null && settings.drawingTimeLimit !== undefined) {
      this.drawingTimeLimit = settings.drawingTimeLimit;
    }
    if (settings.guessingTimeLimit !== null && settings.guessingTimeLimit !== undefined) {
      this.guessingTimeLimit = settings.guessingTimeLimit;
    }
  }

  applyRoomState(roomState: ServerEventOf<"room_state">) {
    // The snapshot is authoritative for round state. The one exception: our own drawing
    // and card for the drawing round we are still in, which a pre-join snapshot omits and
    // which DrawingPhase may still be resending. A client that missed start_round sees a
    // new round number here and drops its previous round's drawing and card.
    const keepOwnRound = roomState.gamePhase === "drawing" && roomState.currentRound === this.currentRound;
    const ownDrawing = keepOwnRound ? this.players.get(this.localPlayerId)?.drawing : undefined;
    const ownCard = keepOwnRound ? this.localPlayerCard : undefined;
    this.setPlayers(roomState.players);
    this.hostId = roomState.hostId ?? null;
    this.#enterPhase(
      roomState.gamePhase,
      roomState.readyCount ?? this.readyCount,
      roomState.totalPlayers ?? this.totalPlayers,
    );
    if (roomState.currentRound !== undefined) this.currentRound = roomState.currentRound;
    this.applySettingsUpdate({
      difficulty: roomState.difficulty,
      rounds: roomState.maxRounds,
      drawingTimeLimit: roomState.drawingTimeLimit,
      guessingTimeLimit: roomState.guessingTimeLimit,
    });
    if (typeof roomState.serverTime === "number") this.serverClockOffset = roomState.serverTime - Date.now();
    this.roundStartTime = roomState.roundStartTime ?? undefined;
    this.guessingStartTime = roomState.guessingStartTime ?? undefined;
    this.guessTargets = roomState.guessTargets ?? {};
    for (const player of this.players.values()) {
      player.drawing = roomState.drawings?.[player.id] ?? (player.id === this.localPlayerId ? ownDrawing : undefined);
    }
    // The server keeps a leaver's drawing for the round; it has no seat in `players` any more.
    this.#departedDrawings = new Map(
      Object.entries(roomState.drawings ?? {}).filter(([playerId]) => !this.players.has(playerId)),
    );
    this.localPlayerCard = roomState.card ?? ownCard;
    // Sent only while the room shows final results, so a reconnect there sees the award.
    this.crowdFavorites = roomState.crowdFavorites ?? [];
    this.resultsTimer = roomState.resultsTimer ?? null;
    // Only sent while the room shows round results: a reconnect there gets the same screen.
    if (roomState.roundComplete) {
      this.lastRoundResults = roomState.roundComplete.results;
      this.lastHighlights = roomState.roundComplete.highlights ?? null;
      this.lastReveal = roomState.roundComplete.reveal ?? [];
    }
    // Rebuild the end-of-game gallery when the server holds a round we never captured
    // (a missed round_complete) or we hold rounds of an earlier game (a missed restart).
    // The server keeps the gallery in memory only, so an empty one after a deploy does not
    // wipe ours.
    const history = roomState.drawingHistory ?? [];
    const serverLastRound = Math.max(0, ...history.map((e) => e.round));
    if (serverLastRound > this.lastCapturedRound || (roomState.currentRound ?? 0) < this.lastCapturedRound) {
      if ((roomState.currentRound ?? 0) < this.lastCapturedRound) this.totalGuessesMade = 0;
      this.drawingHistory = history.map((entry) => ({ ...entry }));
      this.lastCapturedRound = serverLastRound;
    }
    // The shared lobby doodle: a late joiner or reconnect sees the strokes drawn before it
    // arrived. Outside the lobby the server's list is empty, so a client that missed the
    // game start drops the doodle instead of showing it again after the game.
    this.currentStrokes = (roomState.lobbyStrokes ?? []).map((s) => ({
      color: s.color,
      width: s.width,
      points: [...(s.points ?? [])],
    }));
    this.#partialStroke.clear();
    this.#strokePoints = this.currentStrokes.reduce((sum, s) => sum + s.points.length / 2, 0);
    this.#trimStrokes();
    this.strokesVersion++;
    if (roomState.padVisibility !== undefined) this.roomPadVisible = roomState.padVisibility;
    if (roomState.defaultLocale) this.defaultLocale = roomState.defaultLocale;
    if (roomState.isPrivate !== undefined) this.isPrivateRoom = roomState.isPrivate;
    // Only treat a snapshot that reflects our own membership (i.e. the one sent
    // after our join completes) as authoritative hydration. A spectator has no
    // membership, so any snapshot hydrates them. This keeps the reconnect gate
    // shut on a snapshot that omits us, such as the reply after a refused join.
    if (this.isSpectatorMode || roomState.players.some((p) => p.id === this.localPlayerId)) {
      this.hydrated = true;
      this.hydrations++;
    }
  }

  setPlayerDrawing(playerId: string, playerDrawing: string) {
    const player = this.players.get(playerId);
    if (player) {
      player.drawing = playerDrawing;
    }
  }

  setPlayerConnected(playerId: string, connected: boolean) {
    const player = this.players.get(playerId);
    if (player) {
      player.connected = connected;
    }
  }

  // --- Reset ---
  reset() {
    this.roomCode = "";
    this.serverClockOffset = 0;
    this.hydrated = false;
    this.players.clear();
    this.kickVotes.clear();
    this.hostId = null;
    this.currentRound = 0;
    this.maxRounds = GAME_SETTINGS.rounds.DEFAULT;
    this.difficulty = GAME_SETTINGS.difficulty.DEFAULT;
    this.gamePhase = "lobby";
    this.roundStartTime = undefined;
    this.guessingStartTime = undefined;
    this.drawingTimeLimit = GAME_SETTINGS.drawingTimeLimitSeconds.DEFAULT;
    this.guessingTimeLimit = GAME_SETTINGS.guessingTimeLimitSeconds.DEFAULT;
    this.guessTargets = {};
    this.clearStrokes();
    this.localPlayerCard = undefined;
    this.isSpectatorMode = false;
    this.lastRoundResults = [];
    this.lastHighlights = null;
    this.lastReveal = [];
    this.drawingHistory = [];
    this.#departedDrawings.clear();
    this.totalGuessesMade = 0;
    this.gameEndReason = null;
    this.crowdFavorites = [];
    this.lastCapturedRound = 0;
    this.readyCount = 0;
    this.totalPlayers = 0;
    this.localPadVisible = true;
    this.roomPadVisible = true;
    this.defaultLocale = "en";
    // localPlayerLocale is the player's own choice, like their name: leaving a room keeps it.
    this.isPrivateRoom = true;
  }
}

const game = new GameStore();
const persistedKeys = [
  "localPlayerId",
  "localPlayerName",
  "localPlayerLocale",
  "localPlayerColor",
  "roomCode",
  "defaultLocale",
  "localPadVisible",
] as const;
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.GAME_STATE) ?? "{}");
  for (const key of persistedKeys) {
    if (
      key === "localPlayerColor"
        ? saved[key] === null || AVATAR_COLORS.includes(saved[key])
        : typeof saved[key] === typeof game[key]
    ) {
      Object.assign(game, { [key]: saved[key] });
    }
  }
} catch {
  /* Storage unavailable or invalid. */
}
$effect.root(() => {
  $effect(() => {
    const saved = Object.fromEntries(persistedKeys.map((key) => [key, game[key]]));
    try {
      localStorage.setItem(STORAGE_KEYS.GAME_STATE, JSON.stringify(saved));
    } catch {
      /* Storage unavailable. */
    }
  });
});
export function useGameStore() {
  return game;
}
