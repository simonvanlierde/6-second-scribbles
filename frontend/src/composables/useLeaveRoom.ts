import { useGameConnection } from "@/composables/useGameConnection.svelte";
import { useRouter } from "@/router";
import { useGameStore } from "@/stores/game.svelte";

/**
 * The shared "leave room" action used by every in-game view: send the explicit
 * leave (via disconnect), reset local state, and return home. `leave` skips the
 * navigation, for when the browser has already left the room route (Back).
 */
export function useLeaveRoom() {
  const router = useRouter();
  const store = useGameStore();
  const { disconnect } = useGameConnection();

  function leave() {
    disconnect();
    store.reset();
  }

  function leaveRoom() {
    leave();
    void router.push({ name: "home" });
  }

  return { leave, leaveRoom };
}
