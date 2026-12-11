<script lang="ts">
import AllDrawingsGallery from "@/components/results/AllDrawingsGallery.svelte";
import CrowdFavorite from "@/components/results/CrowdFavorite.svelte";
import DrawingRevealGrid from "@/components/results/DrawingRevealGrid.svelte";
import WinnerCard from "@/components/results/WinnerCard.svelte";
import HdButton from "@/components/ui/HdButton.svelte";
import HdCard from "@/components/ui/HdCard.svelte";
import HdPill from "@/components/ui/HdPill.svelte";
import RoomCodeChip from "@/components/ui/RoomCodeChip.svelte";
import { useGameConnection } from "@/composables/useGameConnection.svelte";
import { useLeaveRoom } from "@/composables/useLeaveRoom";
import { t } from "@/i18n";
import { getOrCreatePlayerId } from "@/shared/playerIdentity";
import { useGameStore } from "@/stores/game.svelte";

const store = useGameStore();
const { leaveRoom } = useLeaveRoom();
const { connect } = useGameConnection();

// The server only refuses new players while a round is being drawn or guessed.
const canJoin = $derived(
  Boolean(store.localPlayerName) && store.gamePhase !== "drawing" && store.gamePhase !== "guessing",
);

function joinGame() {
  store.setSpectatorMode(false);
  store.setLocalPlayer(getOrCreatePlayerId(), store.localPlayerName);
  // Show "Connecting" until the snapshot that includes us, not the spectator's copy.
  store.hydrated = false;
  connect(store.roomCode);
}

const drawings = $derived(store.playersList.filter((player) => player.drawing));
const inRound = $derived(store.gamePhase === "drawing" || store.gamePhase === "guessing");
const standings = $derived(store.getFinalScores());
const topScore = $derived(standings[0]?.score ?? 0);
const winners = $derived(
  standings.filter((player) => player.score === topScore).map((player) => ({ name: player.playerName, color: player.color })),
);
// RoomView only renders this view outside the lobby, so no lobby label is needed.
const phaseLabel = $derived.by(() => {
  if (store.gamePhase === "drawing") return t("spectator.drawingRound");
  if (store.gamePhase === "guessing") return t("spectator.guessingRound");
  if (store.gamePhase === "round_results") return t("spectator.roundResults");
  if (store.gamePhase === "final_results") return t("finalResults.gameOver");
  return t("spectator.watchingRoom");
});
</script>

  <main class="spectator-page">
    <header class="spectator-topbar">
      <div class="spectator-topbar__info">
        <RoomCodeChip code={store.roomCode} />
        <h1 class="spectator-title">{phaseLabel}</h1>
        <p class="spectator-sub">{t("spectator.watchingLive")}</p>
      </div>
      <div class="spectator-topbar__actions">
        {#if canJoin}<HdButton variant="primary" class="join-btn" onclick={joinGame}>{t("roomAccess.joinRoom")}</HdButton>{/if}
        <HdButton variant="secondary" class="leave-btn" onclick={leaveRoom}> {t("spectator.leaveRoom")} </HdButton>
      </div>
    </header>

    {#if inRound}<HdCard class="spectator-section">
      <h2 class="spectator-section__title">{t("spectator.drawings")}</h2>
      <p class="spectator-body" role="status">
        {t("spectator.finishedCount", { ready: store.readyCount, total: store.totalPlayers })}
      </p>
      {#if drawings.length}<div class="spectator-drawings">
        {#each drawings as player (player.id)}<figure class="spectator-drawing">
          <img
            src={player.drawing}
            alt={t('spectator.drawingAlt', { name: player.name })}
            class="spectator-drawing__img"
          />
          <figcaption class="spectator-drawing__name">{player.name}</figcaption>
        </figure>{/each}
      </div>
      {:else}<p class="spectator-body">{t("spectator.noDrawingsYet")}</p>
    {/if}</HdCard>
    {:else if store.gamePhase === 'round_results'}<HdCard class="spectator-section">
      <DrawingRevealGrid />
    </HdCard>
    {:else if store.gamePhase === 'final_results'}{#if store.gameEndReason === "not_enough_players"}<p class="spectator-body">
        {t("finalResults.notEnoughPlayers")}
      </p>{/if}
      <WinnerCard {winners} score={topScore} />
      <CrowdFavorite favorites={store.crowdFavorites} drawings={store.drawingHistory} />
      <HdCard class="spectator-section"><AllDrawingsGallery drawings={store.drawingHistory} /></HdCard>
    {/if}

    <HdCard class="spectator-section">
      <h2 class="spectator-section__title">
        {store.gamePhase === 'final_results' ? t("finalResults.standings") : t("spectator.players")}
      </h2>
      <div class="spectator-players">
        {#each standings as player (player.playerId)}<HdPill>
          {player.playerName}
          <span class="spectator-players__score">{t("common.pointsShort", { count: player.score })}</span>
        </HdPill>{/each}
      </div>
    </HdCard>
  </main>

<style>
:global(.spectator-page) {
  max-width: 1100px;
  margin: 0 auto;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  position: relative;
  z-index: 1;
}
:global(.spectator-topbar) {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  /* Clear the globally-fixed settings gear (App.svelte, top/right ≈ 20px). */
  padding-right: calc(var(--space-4) + 52px);
}
:global(.spectator-topbar__actions) {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
:global(.spectator-title) {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: var(--text-display-sm);
  line-height: 1.15;
  margin: 10px 0 0;
  color: var(--color-ink);
}
:global(.spectator-sub) {
  font-family: var(--font-body);
  color: var(--color-ink-muted);
  margin: 4px 0 0;
}
:global(.spectator-section) {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
:global(.spectator-section__title) {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: var(--text-heading-md);
  margin: 0;
  color: var(--color-ink);
}
:global(.spectator-players) {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
:global(.spectator-players__score) {
  color: var(--color-ink-muted);
}
:global(.spectator-drawings) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--space-3);
}
:global(.spectator-drawing) {
  margin: 0;
  border: 2px solid var(--color-ink);
  border-radius: var(--r-input);
  overflow: hidden;
  background: var(--color-paper);
}
:global(.spectator-drawing__img) {
  display: block;
  width: 100%;
  height: 180px;
  object-fit: contain;
}
:global(.spectator-drawing__name) {
  padding: 8px 12px;
  font-family: var(--font-body);
  color: var(--color-ink);
  border-top: 1.5px dashed var(--color-ink);
}
:global(.spectator-body) {
  font-family: var(--font-body);
  color: var(--color-ink-muted);
  margin: 0;
}
</style>
