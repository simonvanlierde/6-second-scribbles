class SettingsPanelState {
  isOpen = $state(false);
  focusNameOnOpen = $state(false);
  // Action to resume once the player has picked a name (e.g. the Create room
  // click that triggered the name prompt). SettingsPanel runs it on close.
  pendingNameAction = $state<(() => void) | null>(null);

  open(): void {
    this.focusNameOnOpen = false;
    this.pendingNameAction = null;
    this.isOpen = true;
  }

  openForName(action?: () => void): void {
    this.focusNameOnOpen = true;
    this.pendingNameAction = action ?? null;
    this.isOpen = true;
  }

  close(): void {
    this.isOpen = false;
    this.focusNameOnOpen = false;
    this.pendingNameAction = null;
  }
}

const panel = new SettingsPanelState();

export function useSettingsPanel() {
  return panel;
}
