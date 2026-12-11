<script lang="ts">
import HdDialog from "@/components/ui/HdDialog.svelte";
import { useLeaveRoom } from "@/composables/useLeaveRoom";
import { t } from "@/i18n";
import { useGameStore } from "@/stores/game.svelte";

const store = useGameStore();
const { leaveRoom } = useLeaveRoom();
let open = $state(false);

// What leaving costs: the player's round, or the room its host. Null when it costs nothing.
const reason = $derived(
  store.gamePhase === "drawing" || store.gamePhase === "guessing"
    ? store.gamePhase
    : store.isHost && store.playersList.length > 1
      ? "host"
      : null,
);
// Title, message, confirm and cancel keys for each reason.
const copy = {
  drawing: ["leaveDialog.drawingTitle", "leaveDialog.drawingMessage", "leaveDialog.leave", "leaveDialog.stay"],
  guessing: ["leaveDialog.guessingTitle", "leaveDialog.guessingMessage", "leaveDialog.leave", "leaveDialog.stay"],
  host: ["leaveDialog.hostTitle", "leaveDialog.hostMessage", "leaveDialog.leaveRoom", "leaveDialog.stay"],
  // Shown only if the reason ends while the dialog is open (the round ends).
  none: ["leaveDialog.defaultTitle", "", "leaveDialog.leave", "leaveDialog.cancel"],
} as const;
const [title, message, confirmLabel, cancelLabel] = $derived(copy[reason ?? "none"].map((key) => (key ? t(key) : "")));

/** Leave now, or ask first when leaving costs the player their round or the room its host. */
function request() {
  if (reason) open = true;
  else leaveRoom();
}

export { request };
</script>

<HdDialog
  bind:open
  {title}
  {message}
  {confirmLabel}
  {cancelLabel}
  variant="danger"
  onconfirm={leaveRoom}
></HdDialog>
