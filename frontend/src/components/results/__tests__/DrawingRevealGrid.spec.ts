import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import DrawingRevealGrid from "@/components/results/DrawingRevealGrid.svelte";
import { useReactions } from "@/composables/useReactions.svelte";
import { useGameStore } from "@/stores/game.svelte";

const sendMock = vi.fn();

vi.mock("@/composables/useGameConnection.svelte", () => ({
  useGameConnection: () => ({ send: sendMock }),
}));

function seedDrawings() {
  const store = useGameStore();
  store.setPlayers([
    { id: "p1", name: "Alice" },
    { id: "p2", name: "Bob" },
  ]);
  store.setPlayerDrawing("p1", "data:image/png;base64,AAAA");
  store.setPlayerDrawing("p2", "data:image/png;base64,BBBB");
}

beforeEach(() => {
  useGameStore().reset();
  useGameStore().setLocalPlayer("", "");
  sendMock.mockClear();
  useReactions().clear();
  seedDrawings();
});

describe("DrawingRevealGrid", () => {
  it("captions a drawing with its category and what its guesser typed", () => {
    useGameStore().onRoundComplete({
      results: [],
      scores: {},
      reveal: [
        {
          playerId: "p1",
          category: "Kitchen",
          guesserId: "p2",
          guesses: [
            { text: "whisk", matched: true },
            { text: "pan", matched: false },
          ],
        },
      ],
    });

    const wrapper = render(DrawingRevealGrid);
    const caption = wrapper.container.querySelector(".reveal__cell .caption")!;

    expect(caption.textContent).toContain("Kitchen");
    expect(caption.textContent).toContain("Bob guessed:");
    expect(Array.from(caption.querySelectorAll("li"), (li) => li.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "✓ whisk (correct)",
      "✗ pan (missed)",
    ]);
    // Bob's drawing has no reveal yet, so it has no caption.
    expect(wrapper.container.querySelectorAll(".caption")).toHaveLength(1);
  });

  it("still shows the guesses of a guesser who has left the room", () => {
    useGameStore().onRoundComplete({
      results: [],
      scores: {},
      reveal: [{ playerId: "p1", category: "Kitchen", guesserId: "gone", guesses: [{ text: "pan", matched: false }] }],
    });

    const caption = render(DrawingRevealGrid).container.querySelector(".caption")!;

    expect(caption.querySelector(".caption__by")).toBeNull();
    expect(caption.querySelectorAll("li")).toHaveLength(1);
  });

  it("renders one cell per drawing", () => {
    const wrapper = render(DrawingRevealGrid);
    expect(Array.from(wrapper.container.querySelectorAll(".reveal__cell"))).toHaveLength(2);
  });

  it("sends a reaction_send event when a reaction is tapped", async () => {
    const wrapper = render(DrawingRevealGrid);

    // First reaction button of the first drawing's pad.
    await fireEvent.click(wrapper.container.querySelector('[aria-label="Laugh for Alice\'s drawing"]')!);

    expect(sendMock).toHaveBeenCalledWith({
      type: "reaction_send",
      drawingId: "p1",
      reactionKey: "laugh",
    });
  });

  it("renders accumulated reaction badges from the reactions store", async () => {
    const reactions = useReactions();
    reactions.add("p1", "laugh");
    reactions.add("p1", "laugh");

    const wrapper = render(DrawingRevealGrid);
    await tick();

    const badge = wrapper.container.querySelector(".reveal__badge")!;
    expect(badge !== null).toBe(true);
    expect(badge.textContent!).toContain("2");
  });

  it("opens a tapped drawing full size and closes it again", async () => {
    const wrapper = render(DrawingRevealGrid);
    const dialog = () => wrapper.container.querySelector<HTMLDialogElement>("dialog.hd-viewer")!;
    expect(dialog().open).toBe(false);

    await fireEvent.click(wrapper.getByRole("button", { name: "Enlarge Alice's drawing" }));
    expect(dialog().open).toBe(true);
    expect(dialog().querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");

    await fireEvent.click(dialog().querySelector('[data-testid="hd-dialog-close"]')!);
    expect(dialog().open).toBe(false);
  });
});
