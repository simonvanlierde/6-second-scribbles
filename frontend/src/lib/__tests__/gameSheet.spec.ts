import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildGameSheet,
  layoutCell,
  layoutSheet,
  type Measure,
  paginate,
  planColumns,
  renderGameSheet,
  SHEET,
  type SheetOp,
  wrapWords,
} from "@/lib/gameSheet";
import type { GalleryDrawing } from "@/shared/types";

// Half the font size per character: close enough to a handwriting face for the layout.
const measure: Measure = (text, font) => Array.from(text).length * Number(/(\d+)px/.exec(font)?.[1] ?? 20) * 0.5;

const DATE = new Date(2026, 11, 19, 21, 30);
const ROOM_CODE = "QWX234";

function drawing(playerId: string, name: string, round: number, extra: Partial<GalleryDrawing> = {}): GalleryDrawing {
  return {
    playerId,
    name,
    color: "var(--avatar-2)",
    round,
    drawing: `data:image/webp;base64,${playerId}-${round}`,
    category: "Kitchen",
    items: [
      { text: "kettle", matched: true },
      { text: "whisk", matched: false },
    ],
    guesserId: null,
    guesses: [{ text: "kettle", matched: true }],
    ...extra,
  };
}

function game(players: number, rounds: number) {
  const ids = Array.from({ length: players }, (_, i) => `player-${i}-7f3a9c`);
  const scores = ids.map((playerId, i) => ({
    playerId,
    playerName: `Player ${i + 1}`,
    score: 40 - i,
    color: "var(--avatar-1)",
  }));
  const drawings: GalleryDrawing[] = [];
  for (let round = 1; round <= rounds; round += 1) {
    ids.forEach((id, i) => {
      drawings.push(
        drawing(id, `Player ${i + 1}`, round, {
          guesserId: ids[(i + 1) % players] ?? null,
          items: Array.from({ length: 10 }, (_, k) => ({ text: `something long ${k}`, matched: k % 3 === 0 })),
          guesses: Array.from({ length: 10 }, (_, k) => ({ text: `a wild guess ${k}`, matched: k % 4 === 0 })),
        }),
      );
    });
  }
  return { ids, scores, drawings };
}

const texts = (ops: SheetOp[]) => ops.flatMap((op) => (op.kind === "text" ? [op.text] : []));

describe("planColumns", () => {
  it.each([
    [1, 1, 400, 1200],
    [3, 3, 400, 1392],
    [6, 6, 352, 2400],
    [7, 4, 400, 1824],
    [10, 5, 400, 2256],
  ])("lays %i players out as %i columns of %i px on a %i px sheet", (players, columns, tile, width) => {
    expect(planColumns(players)).toEqual({ columns, tile, width });
  });

  it("never goes past the widest sheet or below the smallest tile", () => {
    for (let players = 1; players <= 24; players += 1) {
      const plan = planColumns(players);
      expect(plan.width).toBeLessThanOrEqual(SHEET.maxWidth);
      expect(plan.tile).toBeGreaterThanOrEqual(SHEET.minTile);
    }
  });
});

describe("paginate", () => {
  it("keeps everything on one page when it fits", () => {
    expect(paginate([100, 100, 100], 200, 100, 1000)).toEqual([[0, 1, 2]]);
  });

  it("starts a new page when the next block would not fit, counting the first page's extra", () => {
    expect(paginate([300, 300, 300, 300], 100, 300, 1000)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(paginate([300, 300, 300, 300, 300], 100, 0, 1000)).toEqual([
      [0, 1, 2],
      [3, 4],
    ]);
  });

  it("gives a block taller than a page a page of its own", () => {
    expect(paginate([2000, 100], 100, 0, 1000)).toEqual([[0], [1]]);
  });

  it("returns one empty page for a game without rounds", () => {
    expect(paginate([], 100, 0, 1000)).toEqual([[]]);
  });
});

describe("wrapWords", () => {
  const font = "20px x";

  it("wraps at the width and cuts a word wider than a line", () => {
    const placed = wrapWords(
      [
        { text: "aaaa", font },
        { text: "bbbb", font },
        { text: "c".repeat(30), font },
      ],
      100,
      30,
      measure,
    );
    expect(placed.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [50, 0],
      [0, 30],
    ]);
    expect(placed[2]?.w).toBeLessThanOrEqual(100);
    expect(placed[2]?.text.endsWith("…")).toBe(true);
  });
});

describe("buildGameSheet", () => {
  it("keeps a player who left, up to their last drawing, and marks missing drawings", () => {
    const scores = [
      { playerId: "a", playerName: "Ada", score: 9, color: "var(--avatar-1)" },
      { playerId: "b", playerName: "Bo", score: 9, color: "var(--avatar-2)" },
      { playerId: "c", playerName: "Cy", score: 4, color: "var(--avatar-3)" },
    ];
    const drawings = [
      drawing("a", "Ada", 1, { guesserId: "z" }),
      drawing("z", "Zed", 1),
      drawing("z", "Zed", 2),
      drawing("a", "Ada", 2),
      drawing("b", "Bo", 3),
    ];
    const sheet = buildGameSheet({ scores, drawings, rounds: 3, date: DATE, locale: "en" });

    expect(sheet.standings.map((s) => [s.name, s.rank])).toEqual([
      ["Ada", 1],
      ["Bo", 1],
      ["Cy", 3],
    ]);
    expect(sheet.rounds.map((r) => r.cells.map((c) => `${c.name}:${c.drawing ? "drawn" : "none"}`))).toEqual([
      ["Ada:drawn", "Bo:none", "Cy:none", "Zed:drawn"],
      ["Ada:drawn", "Bo:none", "Cy:none", "Zed:drawn"],
      ["Ada:none", "Bo:drawn", "Cy:none"],
    ]);
    // The guesser left, but their name is still known from their drawings.
    expect(sheet.rounds[0]?.cells[0]?.guesser).toBe("Zed");
    expect(sheet.date).toBe("December 19, 2026");
  });

  it("puts no room code or player id on the sheet", () => {
    const { ids, scores, drawings } = game(4, 3);
    const sheet = buildGameSheet({ scores, drawings, rounds: 3, date: DATE, locale: "en" });
    const shown = texts(layoutSheet(sheet, measure).flatMap((page) => page.ops)).join("\n");
    expect(shown).toContain("Before the Ink Dries");
    expect(shown).toContain("Player 1");
    for (const secret of [ROOM_CODE, ...ids]) expect(shown).not.toContain(secret);
    expect(
      JSON.stringify({ ...sheet, rounds: sheet.rounds.map((r) => r.cells.map((c) => ({ ...c, drawing: null }))) }),
    ).not.toMatch(/player-\d-7f3a9c/);
  });
});

describe("layoutSheet", () => {
  it("lays a 10-player, 10-round game out on a few pages within the canvas limits", () => {
    const { scores, drawings } = game(10, 10);
    const pages = layoutSheet(buildGameSheet({ scores, drawings, rounds: 10, date: DATE, locale: "en" }), measure);

    expect(pages.length).toBeGreaterThan(1);
    expect(pages.length).toBeLessThanOrEqual(5);
    for (const page of pages) {
      expect(page.width).toBeLessThanOrEqual(SHEET.maxWidth);
      expect(page.height).toBeLessThanOrEqual(SHEET.maxPageHeight);
      for (const op of page.ops) {
        if (op.kind === "line") continue;
        expect(op.x).toBeGreaterThanOrEqual(0);
        expect(op.y).toBeLessThanOrEqual(page.height);
      }
    }
    expect(pages.flatMap((p) => p.ops).filter((op) => op.kind === "drawing")).toHaveLength(100);
    // Standings only on the first page; the title and page number on each.
    expect(texts(pages[0]?.ops ?? [])).toContain("Final standings");
    expect(texts(pages[1]?.ops ?? [])).not.toContain("Final standings");
    expect(texts(pages[1]?.ops ?? [])).toContain(`December 19, 2026 · 2/${pages.length}`);
  });

  it("highlights a guessed word without the comma after it", () => {
    const cell = {
      name: "Ada",
      color: "#fff",
      drawing: null,
      category: "Kitchen",
      items: [
        { text: "kettle", matched: true },
        { text: "whisk", matched: true },
      ],
      guesser: "",
      guesses: [],
    };
    const { ops } = layoutCell(cell, SHEET.tile, measure);
    const swipes = ops.filter((op) => op.kind === "box" && op.fill === "#b5e6b5");
    const font = '700 22px "Patrick Hand", system-ui, sans-serif';
    // 3 px of overhang each side.
    expect(swipes.map((op) => (op.kind === "box" ? op.w : 0))).toEqual([
      measure("kettle", font) + 6,
      measure("whisk", font) + 6,
    ]);
  });

  it("draws a placeholder where a drawing is missing", () => {
    const scores = [{ playerId: "a", playerName: "Ada", score: 0, color: "var(--avatar-1)" }];
    const [page] = layoutSheet(buildGameSheet({ scores, drawings: [], rounds: 1, date: DATE, locale: "en" }), measure);
    expect(texts(page?.ops ?? [])).toContain("No drawing");
    expect(page?.ops.some((op) => op.kind === "box" && op.dashed)).toBe(true);
  });
});

describe("renderGameSheet", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads the fonts before painting, paints a broken drawing as missing, and names files by date only", async () => {
    const calls: string[] = [];
    const ctx = new Proxy({ measureText: (text: string) => ({ width: text.length * 10 }) } as Record<string, unknown>, {
      get: (target, key) =>
        key in target
          ? target[key as string]
          : (...args: unknown[]) => {
              calls.push(`${String(key)}:${String(args[0])}`);
            },
      set: () => true,
    });
    const canvases: { width: number; height: number }[] = [];
    vi.spyOn(document, "createElement").mockImplementation(() => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ctx,
        toBlob: (cb: (b: Blob) => void, type: string) => cb(new Blob(["x"], { type })),
      };
      canvases.push(canvas);
      return canvas as unknown as HTMLCanvasElement;
    });
    vi.stubGlobal(
      "Image",
      class {
        onerror: (() => void) | null = null;
        set src(_: string) {
          queueMicrotask(() => this.onerror?.());
        }
      },
    );
    const load = vi.fn(async () => {
      calls.push("fonts.load");
      return [];
    });
    Object.defineProperty(document, "fonts", { configurable: true, value: { load, ready: Promise.resolve() } });

    const scores = [{ playerId: "a", playerName: "Ada", score: 3, color: "#ffb4a2" }];
    const sheet = buildGameSheet({ scores, drawings: [drawing("a", "Ada", 1)], rounds: 1, date: DATE, locale: "en" });
    const files = await renderGameSheet(sheet, DATE);

    expect(load).toHaveBeenCalled();
    expect(calls.indexOf("fonts.load")).toBeLessThan(calls.findIndex((c) => c.startsWith("fillText")));
    expect(calls).toContain("fillText:No drawing");
    expect(files.map((f) => [f.name, f.type])).toEqual([["before-the-ink-dries-2026-12-19.png", "image/png"]]);
    // Each page's pixels are given back once encoded: iOS Safari caps the canvas memory of a tab.
    expect(canvases.filter((c) => c.width || c.height)).toEqual([]);
  });
});
