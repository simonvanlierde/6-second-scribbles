import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import GameHeader from "@/components/game/GameHeader.svelte";
import { useSettingsPanel } from "@/composables/useSettingsPanel.svelte";
import { useGameStore } from "@/stores/game.svelte";

describe("GameHeader", () => {
  beforeEach(() => {
    useGameStore().reset();
    useGameStore().setLocalPlayer("", "");
  });

  it("renders the timer value and round progress", () => {
    const store = useGameStore();
    store.currentRound = 2;
    store.maxRounds = 5;

    const wrapper = render(GameHeader, { props: { timeLeft: 42 } });

    expect(wrapper.container.textContent!).toContain("42");
    expect(wrapper.container.textContent!).toContain("2");
  });

  it("shows the initial of the name the server kept, not the typed one", () => {
    const store = useGameStore();
    store.setLocalPlayer("p1", "\u202eSam");
    store.setPlayers([{ id: "p1", name: "Sam" }]);

    const wrapper = render(GameHeader, { props: { timeLeft: 30 } });

    expect(wrapper.container.querySelector(".game-header__avatar")?.textContent?.trim()).toBe("S");
    expect(store.localPlayerName).toBe("\u202eSam");
  });

  it("emits leave when the leave button is clicked", async () => {
    const onleave = vi.fn();
    const wrapper = render(GameHeader, { props: { timeLeft: 30, onleave } });

    await fireEvent.click(wrapper.container.querySelector('button[aria-label="Leave"]')!);

    expect(onleave).toHaveBeenCalledTimes(1);
  });

  it.each(["game", "final"] as const)("opens Settings from its own button in the %s header", async (variant) => {
    const settings = useSettingsPanel();
    settings.close();
    const wrapper = render(GameHeader, { props: { variant, title: "Game over" } });

    await fireEvent.click(wrapper.getByRole("button", { name: "Settings" }));

    expect(settings.isOpen).toBe(true);
    settings.close();
  });

  it("shows who is ready beside the score, not beside the round", () => {
    const store = useGameStore();
    store.currentRound = 1;
    store.maxRounds = 3;
    store.readyCount = 1;
    store.totalPlayers = 2;

    const wrapper = render(GameHeader, { props: { timeLeft: 5 } });

    expect(wrapper.container.querySelector(".game-header__round")?.textContent?.trim()).toBe("Round 1 / 3");
    expect(wrapper.container.querySelector(".game-header__score")?.textContent).toMatch(/0 pts\s*·\s*1\/2/);
  });
});
