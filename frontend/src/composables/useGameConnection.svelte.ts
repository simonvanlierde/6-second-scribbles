import { handleServerEvent } from "@/composables/connection/handlers";
import { useNotifications } from "@/composables/notifications.svelte";
import { BACKEND_HOST, UI_TIMINGS } from "@/config/gameConfig";
import {
  type ClientEvent,
  ClientEventSchema,
  PROTOCOL_VERSION,
  type ServerEvent,
  ServerEventSchema,
} from "@/generated/protocol";
import { useRouter } from "@/router";
import { createLogger } from "@/shared/logger";
import { getRejoinKey } from "@/shared/playerIdentity";
import { useGameStore } from "@/stores/game.svelte";

const log = createLogger("WebSocket");

// Singleton WebSocket connection shared across all components
let ws: WebSocket | null = null;
let isObserverConnection = $state(false);
let heartbeatInterval: number | null = null;

// Auto-reconnect state. The client treats a dropped socket as recoverable and
// re-runs the join handshake with exponential backoff, so transient drops and
// server restarts self-heal without losing the player's place in the game.
type ConnectionStatus = "disconnected" | "connecting" | "connected" | "reconnecting";
let connectionStatus = $state<ConnectionStatus>("disconnected");
let intentionalClose = false;
// True once the retry budget is spent: the UI offers a manual retry, and the
// browser coming back online or the tab becoming visible tries again.
let connectionLost = $state(false);
// The server speaks a newer protocol than this bundle: the UI offers a reload, never forces one.
let updateAvailable = $state(false);
let listening = false;
let reconnectTimer: number | null = null;
let reconnectAttempts = 0;
let lastRoomCode: string | null = null;
let lastConnectOptions: ConnectOptions = {};
const MAX_RECONNECT_ATTEMPTS = 12;
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 5000;

type ConnectOptions = {
  observeOnly?: boolean;
  isRetry?: boolean;
};

export function useGameConnection() {
  const store = useGameStore();
  const router = useRouter();
  const { showNotification } = useNotifications();

  const ctx = {
    store,
    router,
    showNotification,
    send,
    watch: (roomCode: string) => connect(roomCode, { observeOnly: true }),
  };

  function connect(roomCode: string, options: ConnectOptions = {}) {
    const normalizedRoomCode = roomCode.trim();
    if (!normalizedRoomCode) {
      log.debug("Refused to connect without a room code");
      return;
    }

    const observeOnly = options.observeOnly ?? false;
    // A fresh (non-retry) connect resets the backoff and re-arms auto-reconnect.
    if (!options.isRetry) reconnectAttempts = 0;
    intentionalClose = false;
    lastRoomCode = normalizedRoomCode;
    lastConnectOptions = { observeOnly };
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    connectionStatus = options.isRetry ? "reconnecting" : "connecting";
    connectionLost = false;

    if (ws) {
      ws.close();
    }
    store.isSpectatorMode = observeOnly;
    isObserverConnection = observeOnly;

    const url = `${BACKEND_HOST}/ws/${normalizedRoomCode}`;
    const socket = new WebSocket(url);
    ws = socket;

    socket.onopen = () => {
      if (ws !== socket) return;
      connectionStatus = "connected";
      reconnectAttempts = 0;

      if (!observeOnly) {
        store.addPlayer(store.localPlayerId, store.localPlayerName);
        send({
          type: "join",
          playerId: store.localPlayerId,
          name: store.localPlayerName,
          preferredLocale: store.localPlayerLocale,
          preferredColor: store.localPlayerColor,
          rejoinKey: getRejoinKey(),
        });
        send({
          type: "request_game_state",
          playerId: store.localPlayerId || null,
        });
      } else {
        store.isSpectatorMode = true;
        // The server answers with a fresh room_state, then pushes every room event.
        send({ type: "watch" });
      }

      startHeartbeat();
    };

    socket.onmessage = (event: MessageEvent) => {
      if (ws !== socket) return; // ignore messages queued on a superseded socket
      try {
        const raw = JSON.parse(event.data);
        // Read before the schema: a breaking deploy can make this very message fail to parse.
        if (raw?.type === "room_state" && raw.protocolVersion > PROTOCOL_VERSION) updateAvailable = true;
        const result = ServerEventSchema.safeParse(raw);
        if (!result.success) {
          log.error("Invalid message from server:", result.error.issues, "Raw:", event.data);
          return;
        }
        handleMessage(result.data);
      } catch (error) {
        log.error("Failed to parse message:", error, "Raw:", event.data);
      }
    };

    socket.onerror = (error) => {
      log.error("Connection error:", error);
    };

    socket.onclose = (event) => {
      log.debug("Connection closed:", event.code, event.reason);
      // Ignore the close of a socket we've already replaced (e.g. a fresh connect
      // or an in-flight retry superseded this one).
      if (ws !== socket) return;
      stopHeartbeat();
      isObserverConnection = false;
      ws = null;

      // 1008 = server policy close (e.g. room full): retrying would loop, so stop.
      const terminal = event.code === 1008;
      const canReconnect =
        !intentionalClose && !terminal && Boolean(lastRoomCode) && reconnectAttempts < MAX_RECONNECT_ATTEMPTS;
      if (!canReconnect) {
        connectionStatus = "disconnected";
        connectionLost = !intentionalClose && !terminal && Boolean(lastRoomCode);
        return;
      }

      connectionStatus = "reconnecting";
      const delay = Math.min(RECONNECT_BASE_MS * 2 ** reconnectAttempts, RECONNECT_MAX_MS);
      reconnectAttempts += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (lastRoomCode) connect(lastRoomCode, { ...lastConnectOptions, isRetry: true });
      }, delay);
    };
  }

  function retry() {
    if (lastRoomCode) connect(lastRoomCode, lastConnectOptions);
  }

  function retryIfLost() {
    if (connectionLost && document.visibilityState === "visible") retry();
  }

  if (!listening && typeof window !== "undefined") {
    listening = true;
    window.addEventListener("online", retryIfLost);
    document.addEventListener("visibilitychange", retryIfLost);
  }

  function send(message: ClientEvent) {
    const result = ClientEventSchema.safeParse(message);
    if (!result.success) {
      log.error("Refused to send invalid client event:", result.error.issues, "Raw:", message);
      return false;
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(result.data));
      return true;
    }
    return false;
  }

  function handleMessage(message: ServerEvent) {
    log.debug("Received:", message.type);
    handleServerEvent(message, ctx);
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatInterval = window.setInterval(() => {
      send({ type: "heartbeat" });
    }, UI_TIMINGS.HEARTBEAT_INTERVAL_MS);
  }

  function stopHeartbeat() {
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }
  }

  function disconnect() {
    // User-initiated leave: stop any pending auto-reconnect and stay closed.
    intentionalClose = true;
    reconnectAttempts = 0;
    lastRoomCode = null;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    // Tell the server this is an intentional leave (immediate removal) rather
    // than a drop (which would keep us as a "reconnecting" presence).
    if (ws && ws.readyState === WebSocket.OPEN && !isObserverConnection) {
      send({ type: "leave" });
    }
    stopHeartbeat();
    if (ws) {
      ws.close();
      ws = null;
    }
    connectionStatus = "disconnected";
    connectionLost = false;
    isObserverConnection = false;
    store.isSpectatorMode = false;
  }

  return {
    get connectionStatus() {
      return connectionStatus;
    },
    set connectionStatus(value) {
      connectionStatus = value;
    },
    get connectionLost() {
      return connectionLost;
    },
    get updateAvailable() {
      return updateAvailable;
    },
    retry,
    connect,
    send,
    disconnect,
    // exposed for tests
    handleMessage,
  };
}
