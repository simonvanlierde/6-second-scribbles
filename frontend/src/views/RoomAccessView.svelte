<script lang="ts">
import { onDestroy, untrack } from "svelte";
import HowToPlayDialog from "@/components/home/HowToPlayDialog.svelte";
import HdButton from "@/components/ui/HdButton.svelte";
import HdCard from "@/components/ui/HdCard.svelte";
import HdInput from "@/components/ui/HdInput.svelte";
import HdLogo from "@/components/ui/HdLogo.svelte";
import HdPill from "@/components/ui/HdPill.svelte";
import RoomCodeChip from "@/components/ui/RoomCodeChip.svelte";
import { useCreateRoom } from "@/composables/useCreateRoom";
import { useGameConnection } from "@/composables/useGameConnection.svelte";
import { PLAYER_NAME_MAX_LENGTH } from "@/config/gameConfig";
import { RoomStatusResponseSchema } from "@/generated/api";
import { t } from "@/i18n";
import { apiRequest } from "@/lib/api";
import { useRoute, useRouter } from "@/router";
import { getOrCreatePlayerId } from "@/shared/playerIdentity";
import { hasVisibleName } from "@/shared/playerName";
import { isValidRoomCode, normalizeRoomCode } from "@/shared/roomCode";
import type { GamePhase } from "@/shared/types";
import { useGameStore } from "@/stores/game.svelte";

const route = useRoute();
const router = useRouter();
const store = useGameStore();
const { connect } = useGameConnection();
const { createRoom } = useCreateRoom();

const rawRoomCode = $derived(String(route.params.roomCode || ""));
const roomCode = $derived(normalizeRoomCode(rawRoomCode));
const isInvalidCode = $derived(!isValidRoomCode(roomCode));
let roomExists = $state(false);
let roomPlayerCount = $state(0);
let roomPhase = $state<GamePhase | null>(null);
let roomDrawingTime = $state<number | undefined>();
let howOpen = $state(false);
let isLoadingRoom = $state(false);
let statusError = $state<string | null>(null);
let playerNameDraft = $state(store.localPlayerName);
let isSubmitting = $state(false);
// Set by a Join attempt with a blank name; the hint stays hidden until then.
let nameMissing = $state(false);
let requestVersion = 0;

const hasName = $derived(hasVisibleName(playerNameDraft));
const joinable = $derived(roomExists && !isInvalidCode && !statusError && !isLoadingRoom);
let nameInput = $state<HdInput>();
const isInProgress = $derived(roomPhase === "drawing" || roomPhase === "guessing");
const phaseLabel = $derived.by(() => {
  switch (roomPhase) {
    case "lobby":
      return t("roomAccess.lobby");
    case "drawing":
    case "guessing":
      return t("roomAccess.gameInProgress");
    case "round_results":
      return t("roomAccess.roundResults");
    case "final_results":
      return t("roomAccess.finalResults");
    default:
      return t("roomEntry.checkingRoom");
  }
});
const nextStep = $derived.by(() => {
  switch (roomPhase) {
    case "drawing":
    case "guessing":
      return t("roomEntry.roomInProgress");
    case "round_results":
      return t("roomAccess.nextRoundResults");
    case "final_results":
      return t("roomAccess.nextFinalResults");
    default:
      return t("roomAccess.nextLobby");
  }
});
// Focus the name on load for a mouse or trackpad only: on a touch screen it
// would open the keyboard over the page before the visitor has read it.
$effect(() => {
  if (nameInput && window.matchMedia("(pointer: fine)").matches) nameInput.focus();
});
// Body copy for terminal states (invalid / missing / failed) — the joinable
// state renders its own pieces (player count pill, in-progress note) instead.
const terminalBody = $derived.by(() => {
  if (statusError) return t("roomEntry.tryGoBack");
  if (isInvalidCode) return t("roomEntry.invalidCodeText");
  return t("roomAccess.roomDoesNotExist");
});
const primaryActionLabel = $derived(
  isSubmitting ? t("roomAccess.connecting") : isInProgress ? t("roomAccess.watchRoom") : t("roomAccess.joinRoom"),
);

async function loadRoomStatus(nextRoomCode: string) {
  const version = ++requestVersion;
  isLoadingRoom = true;
  statusError = null;
  roomExists = false;
  roomPlayerCount = 0;
  roomPhase = null;
  roomDrawingTime = undefined;

  if (!nextRoomCode || isInvalidCode) {
    isLoadingRoom = false;
    return;
  }

  try {
    const data = await apiRequest(`/api/rooms/${nextRoomCode}/status`, {
      schema: RoomStatusResponseSchema,
    });

    if (version !== requestVersion) return;

    roomExists = Boolean(data.exists);
    roomPlayerCount = typeof data.players === "number" ? data.players : 0;
    roomPhase = data.game_phase ?? "lobby";
    roomDrawingTime = data.drawing_time_limit ?? undefined;
  } catch {
    if (version !== requestVersion) return;
    statusError = t("roomAccess.loadFailed");
  } finally {
    if (version === requestVersion) {
      isLoadingRoom = false;
    }
  }
}

$effect(() => {
  const nextRoomCode = roomCode;
  untrack(() => {
    void loadRoomStatus(nextRoomCode);
  });
});

function leaveRoom() {
  router.push({ name: "home" });
}

function connectToRoom(observeOnly = false) {
  const name = playerNameDraft.trim();
  if (!hasName || isSubmitting || !roomExists || !roomCode) return;

  isSubmitting = true;
  store.localPlayerName = name;
  store.roomCode = roomCode;

  if (observeOnly) {
    store.isSpectatorMode = true;
    connect(roomCode, { observeOnly: true });
  } else {
    store.isSpectatorMode = false;
    store.setLocalPlayer(getOrCreatePlayerId(), name);
    connect(roomCode);
  }

  isSubmitting = false;
}

function handlePrimaryAction() {
  if (!hasName) {
    nameMissing = true;
    nameInput?.focus();
    return;
  }
  connectToRoom(isInProgress);
}

onDestroy(() => {
  requestVersion++;
});
</script>

  <main class="access-page">
    <HdCard class="access-card">
      <div class="access-brand">
        <HdLogo class="access-brand__logo" />
        <span class="access-brand__name">{t("home.title")}</span>
      </div>

      {#if joinable}
        <h1 class="access-title">{t("roomAccess.title", { code: roomCode })}</h1>
        <div class="access-pills">
          <HdPill class="access-phase">{phaseLabel}</HdPill>
          <HdPill class="access-players">{t("roomEntry.playersInRoom", { count: roomPlayerCount })}</HdPill>
        </div>

        {#if isInProgress}<HdCard variant="postit" class="access-note">{nextStep}</HdCard>
        {:else}<p class="access-body">{nextStep}</p>{/if}

        <!-- biome-ignore lint/a11y/noLabelWithoutControl: wraps HdInput, which renders the text input, plus its visible label text -->
        <label class="access-name">
          <span class="access-name__label">{t("roomEntry.yourName")}</span>
          <HdInput
            bind:this={nameInput}
            bind:modelValue={playerNameDraft}
            class="name-input"
            maxlength={PLAYER_NAME_MAX_LENGTH}
            autocorrect="off"
            spellcheck={false}
            aria-invalid={nameMissing && !hasName ? true : undefined}
            aria-describedby={nameMissing && !hasName ? "join-hint" : undefined}
            onkeyup={(event: KeyboardEvent) => { if (event.key === "Enter") handlePrimaryAction(); }}
          />
        </label>

        {#if nameMissing && !hasName}<p id="join-hint" class="access-hint">{t(playerNameDraft.trim() ? "roomEntry.nameNotVisible" : "roomEntry.nameRequired")}</p>{/if}

        <div class="access-actions">
          <HdButton variant="secondary" onclick={leaveRoom}>{t("roomEntry.back")}</HdButton>
          <HdButton
            variant="primary"
            disabled={isSubmitting}
            onclick={handlePrimaryAction}
          >
            {primaryActionLabel}
          </HdButton>
        </div>

        <HdButton variant="ghost" class="access-howto" onclick={() => { howOpen = true; }}>{t("home.howToPlay")}</HdButton>
        <HowToPlayDialog bind:open={howOpen} time={roomDrawingTime} />
      {:else}
        <RoomCodeChip code={roomCode} />
        {#if isLoadingRoom}<h1 class="access-title">{t("roomEntry.checkingRoom")}</h1>
        {:else}
          <h1 class="access-title">{statusError ?? (isInvalidCode ? t("roomEntry.invalidCode") : t("roomEntry.roomNotFound"))}</h1>
          <p class="access-body">{terminalBody}</p>
          <div class="access-actions">
            <HdButton variant="secondary" onclick={leaveRoom}>{t("roomEntry.backToHome")}</HdButton>
            <HdButton variant="primary" onclick={createRoom}>{t("home.createRoom")}</HdButton>
          </div>
        {/if}
      {/if}
    </HdCard>
  </main>

<style>
:global(.access-page) {
  min-height: 100svh;
  display: grid;
  place-items: center;
  padding: 24px 20px;
  position: relative;
  z-index: 1;
}
:global(.access-card) {
  width: 100%;
  max-width: 440px;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-6);
}
:global(.access-title) {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: var(--text-display-sm);
  line-height: 1.15;
  margin: 0;
  color: var(--color-ink);
}
/* Phones: start at the top, so the name field and Join sit above where the keyboard
   opens; the top padding clears the fixed Settings button. */
@media (max-width: 600px) {
  :global(.access-page) {
    align-items: start;
    padding-top: 72px;
  }
  :global(.access-title) {
    font-size: var(--text-heading-lg);
  }
}
:global(.access-brand) {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  --logo-size: 40px;
}
:global(.access-brand__name) {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: var(--text-heading-md);
  line-height: 1.15;
  color: var(--color-ink);
}
:global(.access-pills) {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
:global(.access-note) {
  margin: 0;
}
:global(.access-name) {
  display: grid;
  gap: var(--space-2);
}
:global(.access-name__label) {
  font-family: var(--font-body);
  font-size: var(--text-label-md);
  color: var(--color-ink-muted);
}
:global(.access-hint) {
  font-family: var(--font-body);
  font-size: var(--text-label-md);
  color: var(--color-ink);
  margin: 0;
}
:global(.access-body) {
  font-family: var(--font-body);
  font-size: var(--text-body-lg);
  color: var(--color-ink-muted);
  margin: 0;
}
:global(.access-actions) {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
  flex-wrap: wrap;
}
:global(.access-howto) {
  align-self: center;
}
:global(.access-actions) > :only-child {
  margin-left: auto;
  margin-right: auto;
}
</style>
