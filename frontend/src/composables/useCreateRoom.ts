import { showNotification } from "@/composables/notifications.svelte";
import { useGameConnection } from "@/composables/useGameConnection.svelte";
import { useSettingsPanel } from "@/composables/useSettingsPanel.svelte";
import { CreateRoomResponseSchema } from "@/generated/api";
import { t } from "@/i18n";
import { ApiError, apiRequest } from "@/lib/api";
import { useRouter } from "@/router";
import { getOrCreatePlayerId } from "@/shared/playerIdentity";
import { hasVisibleName } from "@/shared/playerName";
import { useGameStore } from "@/stores/game.svelte";

// 429 means the network's room cap or the creation rate limit; an immediate retry fails too.
export function roomCreationError(err: unknown, fallbackKey: string): string {
  return t(err instanceof ApiError && err.status === 429 ? "notifications.tooManyRooms" : fallbackKey);
}

/** Room entry shared by Home and the invite page. Call during component setup. */
export function useCreateRoom() {
  const router = useRouter();
  const store = useGameStore();
  const { connect } = useGameConnection();
  const settingsPanel = useSettingsPanel();

  function ensurePlayerName(resume: () => void): boolean {
    if (hasVisibleName(store.localPlayerName)) return true;
    // Open the name prompt and resume this action once a name is set, so the
    // player's click isn't lost to the detour through Settings.
    settingsPanel.openForName(resume);
    return false;
  }

  async function enterRoom(roomCode: string) {
    store.setLocalPlayer(getOrCreatePlayerId(), store.localPlayerName.trim());
    store.roomCode = roomCode;
    connect(roomCode);
    await router.push({ name: "room", params: { roomCode } });
  }

  // A second click while the first request is out would open a second room.
  let creating = false;

  async function createRoom() {
    if (creating || !ensurePlayerName(createRoom)) return;
    creating = true;
    try {
      // Trailing slash: the backend route is "/" under /rooms, so "/api/rooms" costs a 307 redirect.
      const data = await apiRequest("/api/rooms/", {
        method: "POST",
        schema: CreateRoomResponseSchema,
      });
      await enterRoom(data.room_code);
    } catch (err) {
      showNotification(roomCreationError(err, "notifications.createRoomFailed"), "error");
    } finally {
      creating = false;
    }
  }

  return { ensurePlayerName, enterRoom, createRoom };
}
