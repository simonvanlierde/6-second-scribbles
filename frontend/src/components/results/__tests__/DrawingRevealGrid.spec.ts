import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DrawingRevealGrid from "@/components/results/DrawingRevealGrid.svelte";
import { BURST_MS, MAX_BURSTS, useReactions } from "@/composables/useReactions.svelte";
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

    expect(caption.textContent).not.toContain("guessed");
    expect(caption.querySelectorAll("li")).toHaveLength(1);
  });

  it("shows what the drawing was next to the guesses and ties it to the drawing", () => {
    useGameStore().onRoundComplete({
      results: [],
      scores: {},
      reveal: [
        {
          playerId: "p1",
          category: "Kitchen",
          items: [
            { text: "whisk", matched: true },
            { text: "kettle", matched: false },
          ],
          guesserId: "p2",
          guesses: [{ text: "whisk", matched: true }],
        },
      ],
    });

    const wrapper = render(DrawingRevealGrid);
    const caption = wrapper.container.querySelector<HTMLElement>(".caption")!;
    const [prompt] = caption.querySelectorAll(".caption__side");

    expect(prompt.textContent).toContain("It was:");
    expect(Array.from(prompt.querySelectorAll("li"), (li) => li.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "✓ whisk (correct)",
      "kettle",
    ]);
    const open = wrapper.getByRole("button", { name: "Enlarge Alice's drawing" });
    expect(caption.id).not.toBe("");
    expect(open.getAttribute("aria-describedby")).toBe(caption.id);
    // Bob's drawing has no reveal, so it points at no caption.
    expect(wrapper.getByRole("button", { name: "Enlarge Bob's drawing" }).hasAttribute("aria-describedby")).toBe(false);
  });

  it("says so when the guesser typed nothing", () => {
    useGameStore().onRoundComplete({
      results: [],
      scores: {},
      reveal: [{ playerId: "p1", category: "Kitchen", guesserId: "p2", guesses: [] }],
    });

    expect(render(DrawingRevealGrid).container.querySelector(".caption")?.textContent).toContain(
      "No guesses submitted",
    );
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

  describe("reaction bursts", () => {
    function setReducedMotion(reduce: boolean) {
      vi.spyOn(window, "matchMedia").mockImplementation(
        (query: string) =>
          ({ matches: reduce && query.includes("prefers-reduced-motion"), media: query }) as MediaQueryList,
      );
    }
    const burstsIn = (cell: Element | undefined) => cell?.querySelectorAll(".reveal__burst") ?? [];

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("floats one hidden emoji up from the drawing per reaction, then removes it", async () => {
      setReducedMotion(false);
      const wrapper = render(DrawingRevealGrid);
      const [alice, bob] = wrapper.container.querySelectorAll(".reveal__cell");

      useReactions().add("p1", "laugh");
      useReactions().add("p1", "shock");
      await tick();

      expect(burstsIn(alice)).toHaveLength(2);
      expect(burstsIn(bob)).toHaveLength(0);
      expect(Array.from(burstsIn(alice), (el) => el.getAttribute("aria-hidden"))).toEqual(["true", "true"]);

      vi.advanceTimersByTime(BURST_MS);
      await tick();
      expect(burstsIn(alice)).toHaveLength(0);
    });

    it("caps the bursts on the wall but still counts every reaction", async () => {
      setReducedMotion(false);
      const wrapper = render(DrawingRevealGrid);

      for (let i = 0; i < MAX_BURSTS + 5; i++) useReactions().add(i % 2 ? "p1" : "p2", "laugh");
      await tick();

      expect(wrapper.container.querySelectorAll(".reveal__burst")).toHaveLength(MAX_BURSTS);
      expect(useReactions().countsFor("p1").laugh + useReactions().countsFor("p2").laugh).toBe(MAX_BURSTS + 5);
    });

    it("shows only the count under reduced motion", async () => {
      setReducedMotion(true);
      const wrapper = render(DrawingRevealGrid);

      useReactions().add("p1", "laugh");
      await tick();

      expect(wrapper.container.querySelectorAll(".reveal__burst")).toHaveLength(0);
      expect(wrapper.container.querySelector(".reveal__badge")?.textContent).toContain("1");
    });
  });
});
