export type NotificationType = "info" | "success" | "error";

// A function is read at render time, so a toast raised before the locale loads still shows translated.
type Notification = { id: number; text: string | (() => string); type: NotificationType };

const state = $state({ notifications: [] as Notification[] });
let nextId = 1;

export function showNotification(text: Notification["text"], type: NotificationType = "info", duration = 3000) {
  const id = nextId++;
  state.notifications.push({ id, text, type });
  setTimeout(() => {
    const idx = state.notifications.findIndex((n) => n.id === id);
    if (idx >= 0) state.notifications.splice(idx, 1);
  }, duration);
}

export function useNotifications() {
  return {
    get notifications() {
      return state.notifications;
    },
    showNotification,
  };
}
