/**
 * The game-night sheet: the whole finished game painted as one image (or a few, for a long
 * game), saved on the device. Nothing is uploaded.
 *
 * Built in three steps so the layout can be tested without a canvas:
 * buildGameSheet turns the store's data into display text only (no room code, no player ids),
 * layoutSheet turns that into draw operations per page, and renderGameSheet paints and encodes.
 */

import { DRAWING_PAPER } from "@/config/drawing";
import { t } from "@/i18n";
import type { GalleryDrawing } from "@/shared/types";

// The sheet is always the light theme: it is paper, like the drawings on it.
const INK = "#3a332c";
const INK_MUTED = "#6b6459";
const CARD = "#ffffff";
const PRIMARY_TEXT = "#c53030";
const MARKER_RED = "#f36161";
const MEADOW_GREEN = "#b5e6b5";

const display = (size: number) => `700 ${size}px Kalam, Caveat, system-ui, sans-serif`;
const body = (size: number, bold = false) => `${bold ? "700 " : ""}${size}px "Patrick Hand", system-ui, sans-serif`;

/** Sizes in image pixels. */
export const SHEET = {
  maxWidth: 2400,
  minWidth: 1200,
  margin: 64,
  gap: 32,
  tile: 400,
  minTile: 320,
  pad: 16,
  // About 11.5 Mpx per page at the widest, under the 16.7 Mpx canvas limit of iOS Safari.
  maxPageHeight: 4800,
} as const;
export const MAX_SHEET_BYTES = 8 * 1024 * 1024;

const CARD_RADII = [16, 22, 14, 18];
const AVATAR_RADII = [11, 14, 10, 13];
const SHADOW = 4;

export interface SheetText {
  text: string;
  matched: boolean;
}

export interface SheetCell {
  name: string;
  color: string;
  /** Null when the player made no drawing that round. */
  drawing: string | null;
  category: string;
  items: SheetText[];
  /** Who guessed this drawing; empty when nobody did or their name is gone. */
  guesser: string;
  guesses: SheetText[];
}

export interface SheetStanding {
  rank: number;
  name: string;
  color: string;
  score: number;
}

export interface GameSheet {
  date: string;
  standings: SheetStanding[];
  rounds: { round: number; cells: SheetCell[] }[];
}

interface FinalScore {
  playerId: string;
  playerName: string;
  score: number;
  color: string;
}

/**
 * The sheet's content, as text a player sees. Players still in the room come in standings
 * order and get a placeholder for a round they did not draw; a player who left appears in the
 * rounds up to their last drawing.
 */
export function buildGameSheet(input: {
  scores: FinalScore[];
  drawings: GalleryDrawing[];
  rounds: number;
  date: Date;
  locale?: string;
}): GameSheet {
  const { scores, drawings } = input;
  const names = new Map<string, string>();
  const order: { id: string; name: string; color: string; lastRound: number }[] = [];
  for (const s of scores) {
    names.set(s.playerId, s.playerName);
    order.push({ id: s.playerId, name: s.playerName, color: s.color, lastRound: Number.POSITIVE_INFINITY });
  }
  for (const d of drawings) {
    if (!names.has(d.playerId)) names.set(d.playerId, d.name);
    const known = order.find((p) => p.id === d.playerId);
    if (!known) order.push({ id: d.playerId, name: d.name, color: d.color, lastRound: d.round });
    else if (known.lastRound !== Number.POSITIVE_INFINITY) known.lastRound = Math.max(known.lastRound, d.round);
  }

  const lastRound = Math.max(input.rounds, ...drawings.map((d) => d.round), 0);
  const rounds: GameSheet["rounds"] = [];
  for (let round = 1; round <= lastRound; round += 1) {
    const cells: SheetCell[] = [];
    for (const player of order) {
      const entry = drawings.find((d) => d.playerId === player.id && d.round === round);
      if (!entry && round > player.lastRound) continue;
      cells.push({
        name: entry?.name || player.name,
        color: entry?.color || player.color,
        drawing: entry?.drawing || null,
        category: entry?.category ?? "",
        items: (entry?.items ?? []).map(({ text, matched }) => ({ text, matched })),
        guesser: entry?.guesserId ? (names.get(entry.guesserId) ?? "") : "",
        guesses: (entry?.guesses ?? []).map(({ text, matched }) => ({ text, matched })),
      });
    }
    rounds.push({ round, cells });
  }

  const standings = scores.map((s) => ({
    // Tied players share the rank of the first of them, as on the results screen.
    rank: scores.findIndex((other) => other.score === s.score) + 1,
    name: s.playerName,
    color: s.color,
    score: s.score,
  }));
  const date = new Intl.DateTimeFormat(input.locale, { dateStyle: "long" }).format(input.date);
  return { date, standings, rounds };
}

// --- Layout ------------------------------------------------------------------

export type Measure = (text: string, font: string) => number;

export type SheetOp =
  | {
      kind: "box";
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
      stroke?: string;
      radii?: number[];
      shadow?: number;
      dashed?: boolean;
    }
  | {
      kind: "text";
      x: number;
      y: number;
      text: string;
      font: string;
      color: string;
      align?: "left" | "center" | "right";
    }
  | { kind: "line"; points: [number, number][]; color: string; width: number }
  | { kind: "drawing"; x: number; y: number; w: number; h: number; src: string };

export interface SheetPage {
  width: number;
  height: number;
  ops: SheetOp[];
}

/** How many tiles per line and how wide, so a round never needs more than a few lines. */
export function planColumns(players: number): { columns: number; tile: number; width: number } {
  const { maxWidth, minWidth, margin, gap, tile: maxTile, minTile } = SHEET;
  const fit = Math.floor((maxWidth - 2 * margin + gap) / (minTile + gap));
  const count = Math.max(players, 1);
  const lines = Math.ceil(count / fit);
  const columns = Math.ceil(count / lines);
  const tile = Math.min(maxTile, Math.floor((maxWidth - 2 * margin - (columns - 1) * gap) / columns));
  const width = Math.max(minWidth, columns * tile + (columns - 1) * gap + 2 * margin);
  return { columns, tile, width };
}

/**
 * Group blocks into pages, in order, so no page is taller than `max`. `head` is the height
 * every page starts with and `first` the extra height of the first page; a block taller than
 * a page gets a page of its own.
 */
export function paginate(heights: number[], head: number, first: number, max: number): number[][] {
  const pages: number[][] = [];
  let current: number[] = [];
  let used = head + first;
  heights.forEach((height, index) => {
    if (current.length && used + height > max) {
      pages.push(current);
      current = [];
      used = head;
    }
    current.push(index);
    used += height;
  });
  if (current.length || !pages.length) pages.push(current);
  return pages;
}

/** The text cut to fit `max` pixels, with an ellipsis when cut. */
export function fitText(text: string, max: number, font: string, measure: Measure): string {
  if (measure(text, font) <= max) return text;
  const chars = Array.from(text);
  while (chars.length && measure(`${chars.join("")}…`, font) > max) chars.pop();
  return `${chars.join("")}…`;
}

/** Positions for words that flow left to right and wrap at `width`; each line is `lineHeight` tall. */
export function wrapWords(
  words: { text: string; font: string }[],
  width: number,
  lineHeight: number,
  measure: Measure,
): { x: number; y: number; w: number; text: string }[] {
  const placed: { x: number; y: number; w: number; text: string }[] = [];
  let x = 0;
  let y = 0;
  for (const word of words) {
    const text = fitText(word.text, width, word.font, measure);
    const w = measure(text, word.font);
    const space = measure(" ", word.font);
    if (x > 0 && x + w > width) {
      x = 0;
      y += lineHeight;
    }
    placed.push({ x, y, w, text });
    x += w + space;
  }
  return placed;
}

function shift(ops: SheetOp[], dx: number, dy: number): SheetOp[] {
  return ops.map((op) =>
    op.kind === "line"
      ? { ...op, points: op.points.map(([x, y]) => [x + dx, y + dy] as [number, number]) }
      : { ...op, x: op.x + dx, y: op.y + dy },
  );
}

const LIST_SIZE = 22;
const LIST_LINE = 30;

function list(entries: SheetText[], muteMissed: boolean, width: number, y: number, measure: Measure) {
  const ops: SheetOp[] = [];
  const words = entries.map((e, i) => ({
    text: i < entries.length - 1 ? `${e.text},` : e.text,
    font: body(LIST_SIZE, e.matched),
  }));
  const placed = wrapWords(words, width, LIST_LINE, measure);
  placed.forEach((p, i) => {
    const entry = entries[i];
    if (!entry) return;
    // A highlighter swipe behind what was guessed right, stopping before the comma.
    if (entry.matched) {
      const w = p.text.endsWith(",") ? measure(p.text.slice(0, -1), words[i]?.font ?? body(LIST_SIZE)) : p.w;
      ops.push({ kind: "box", x: p.x - 3, y: y + p.y + 3, w: w + 6, h: LIST_LINE - 4, fill: MEADOW_GREEN });
    }
    const color = !entry.matched && muteMissed ? INK_MUTED : INK;
    ops.push({ kind: "text", x: p.x, y: y + p.y + 2, text: p.text, font: words[i]?.font ?? body(LIST_SIZE), color });
  });
  const height = placed.length ? (placed[placed.length - 1]?.y ?? 0) + LIST_LINE : 0;
  return { ops, height };
}

/** One drawing's tile contents at (0, 0), without the card behind it. */
export function layoutCell(cell: SheetCell, tile: number, measure: Measure): { ops: SheetOp[]; height: number } {
  const { pad } = SHEET;
  const inner = tile - 2 * pad;
  const ops: SheetOp[] = [];
  let y = pad;
  const frameH = Math.round((inner * 3) / 4);
  if (cell.drawing) {
    ops.push({ kind: "drawing", x: pad, y, w: inner, h: frameH, src: cell.drawing });
  } else {
    ops.push({
      kind: "box",
      x: pad,
      y,
      w: inner,
      h: frameH,
      fill: DRAWING_PAPER,
      stroke: INK_MUTED,
      dashed: true,
      radii: [10],
    });
    ops.push({
      kind: "text",
      x: pad + inner / 2,
      y: y + frameH / 2 - 18,
      text: t("finalResults.sheetNoDrawing"),
      font: display(28),
      color: INK_MUTED,
      align: "center",
    });
  }
  y += frameH + 14;

  ops.push({
    kind: "box",
    x: pad,
    y: y + 3,
    w: 26,
    h: 26,
    fill: cell.color,
    stroke: INK,
    radii: AVATAR_RADII.map((r) => r / 2),
  });
  ops.push({
    kind: "text",
    x: pad + 38,
    y,
    text: fitText(cell.name, inner - 38, body(28, true), measure),
    font: body(28, true),
    color: INK,
  });
  y += 40;

  if (cell.category) {
    ops.push({
      kind: "text",
      x: pad,
      y,
      text: fitText(cell.category, inner, display(26), measure),
      font: display(26),
      color: INK,
    });
    y += 40;
    const items = list(cell.items, false, inner, y, measure);
    ops.push(...shift(items.ops, pad, 0));
    y += items.height + 10;
    if (cell.guesser) {
      const label = t("roundResults.guessedBy", { name: cell.guesser });
      ops.push({
        kind: "text",
        x: pad,
        y,
        text: fitText(label, inner, body(20), measure),
        font: body(20),
        color: INK_MUTED,
      });
      y += 28;
    }
    if (cell.guesses.length) {
      const guesses = list(cell.guesses, true, inner, y, measure);
      ops.push(...shift(guesses.ops, pad, 0));
      y += guesses.height;
    } else {
      ops.push({
        kind: "text",
        x: pad,
        y,
        text: t("roundResults.noGuessesSubmitted"),
        font: body(20),
        color: INK_MUTED,
      });
      y += 28;
    }
  }
  return { ops, height: y + pad };
}

function layoutRound(
  round: GameSheet["rounds"][number],
  columns: number,
  tile: number,
  width: number,
  measure: Measure,
) {
  const { gap } = SHEET;
  const ops: SheetOp[] = [];
  const heading = t("finalResults.sheetRound", { round: round.round });
  ops.push({ kind: "text", x: 0, y: 0, text: heading, font: display(40), color: INK });
  const after = measure(heading, display(40)) + 20;
  ops.push({
    kind: "line",
    points: [
      [after, 32],
      [width, 32],
    ],
    color: INK,
    width: 2,
  });
  let y = 72;
  const cells = round.cells.map((cell) => layoutCell(cell, tile, measure));
  for (let start = 0; start < cells.length; start += columns) {
    const line = cells.slice(start, start + columns);
    const height = Math.max(...line.map((c) => c.height));
    for (const [i, cell] of line.entries()) {
      const x = i * (tile + gap);
      ops.push({ kind: "box", x, y, w: tile, h: height, fill: CARD, stroke: INK, radii: CARD_RADII, shadow: SHADOW });
      ops.push(...shift(cell.ops, x, y));
    }
    y += height + gap;
  }
  return { ops, height: y };
}

function layoutStandings(standings: SheetStanding[], width: number, measure: Measure) {
  const ops: SheetOp[] = [];
  ops.push({ kind: "text", x: 0, y: 0, text: t("finalResults.standings"), font: display(36), color: INK });
  let x = 0;
  let y = 64;
  const chipH = 64;
  for (const s of standings) {
    const rank = String(s.rank);
    const name = fitText(s.name, 360, body(30), measure);
    const score = t("common.pointsShort", { count: s.score });
    const rankW = measure(rank, display(30));
    const nameW = measure(name, body(30));
    const scoreW = measure(score, display(28));
    const w = 18 + rankW + 12 + 44 + 14 + nameW + 18 + scoreW + 20;
    if (x > 0 && x + w > width) {
      x = 0;
      y += chipH + 24;
    }
    ops.push({ kind: "box", x, y, w, h: chipH, fill: CARD, stroke: INK, radii: CARD_RADII, shadow: 3 });
    let cx = x + 18;
    ops.push({ kind: "text", x: cx, y: y + 16, text: rank, font: display(30), color: PRIMARY_TEXT });
    cx += rankW + 12;
    ops.push({ kind: "box", x: cx, y: y + 10, w: 44, h: 44, fill: s.color, stroke: INK, radii: AVATAR_RADII });
    ops.push({
      kind: "text",
      x: cx + 22,
      y: y + 19,
      text: Array.from(s.name.trim())[0]?.toUpperCase() ?? "?",
      font: display(24),
      color: INK,
      align: "center",
    });
    cx += 44 + 14;
    ops.push({ kind: "text", x: cx, y: y + 14, text: name, font: body(30), color: INK });
    cx += nameW + 18;
    ops.push({ kind: "text", x: cx, y: y + 17, text: score, font: display(28), color: INK });
    x += w + 24;
  }
  return { ops, height: y + chipH + SHADOW };
}

/** Every page of the sheet as draw operations. Pure: `measure` stands in for the canvas. */
export function layoutSheet(sheet: GameSheet, measure: Measure): SheetPage[] {
  const { margin, gap, maxPageHeight } = SHEET;
  const players = Math.max(1, ...sheet.rounds.map((r) => r.cells.length));
  const { columns, tile, width } = planColumns(players);
  const content = width - 2 * margin;
  const gridWidth = columns * tile + (columns - 1) * gap;
  const gridX = margin + Math.floor((content - gridWidth) / 2);

  const headHeight = margin + 130;
  const standings = layoutStandings(sheet.standings, content, measure);
  const standingsHeight = sheet.standings.length ? standings.height + 56 : 0;
  const rounds = sheet.rounds.map((round) => layoutRound(round, columns, tile, gridWidth, measure));
  const blocks = rounds.map((r) => r.height + 24);
  const pages = paginate(blocks, headHeight + margin, standingsHeight, maxPageHeight);

  return pages.map((indexes, page) => {
    const ops: SheetOp[] = [];
    const title = t("home.title");
    ops.push({ kind: "text", x: margin, y: margin, text: title, font: display(72), color: INK });
    const titleW = measure(title, display(72));
    // A marker underline, drawn a little loose like the rest of the game.
    ops.push({
      kind: "line",
      points: [
        [margin, margin + 104],
        [margin + titleW * 0.5, margin + 98],
        [margin + titleW, margin + 102],
      ],
      color: MARKER_RED,
      width: 6,
    });
    const dateLine = pages.length > 1 ? `${sheet.date} · ${page + 1}/${pages.length}` : sheet.date;
    ops.push({
      kind: "text",
      x: width - margin,
      y: margin + 40,
      text: dateLine,
      font: body(32),
      color: INK_MUTED,
      align: "right",
    });
    let y = headHeight;
    if (page === 0 && sheet.standings.length) {
      ops.push(...shift(standings.ops, margin, y));
      y += standingsHeight;
    }
    for (const index of indexes) {
      const round = rounds[index];
      if (!round) continue;
      ops.push(...shift(round.ops, gridX, y));
      y += blocks[index] ?? 0;
    }
    return { width, height: y + margin, ops };
  });
}

// --- Painting ----------------------------------------------------------------

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

// Avatar colours arrive as tokens (`var(--avatar-3)`), which a canvas cannot read.
function resolveColor(color: string): string {
  const token = /^var\((--[\w-]+)\)$/.exec(color)?.[1];
  return token ? getComputedStyle(document.documentElement).getPropertyValue(token).trim() || CARD : color;
}

async function paintPage(page: SheetPage): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = page.width;
  canvas.height = page.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas");
  ctx.fillStyle = DRAWING_PAPER;
  ctx.fillRect(0, 0, page.width, page.height);
  ctx.textBaseline = "top";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const box = (op: Extract<SheetOp, { kind: "box" }>) => {
    ctx.beginPath();
    ctx.roundRect(op.x, op.y, op.w, op.h, op.radii ?? 0);
  };
  for (const op of page.ops) {
    if (op.kind === "box") {
      if (op.shadow) {
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.roundRect(op.x + op.shadow, op.y + op.shadow, op.w, op.h, op.radii ?? 0);
        ctx.fill();
      }
      box(op);
      ctx.fillStyle = resolveColor(op.fill);
      ctx.fill();
      if (op.stroke) {
        ctx.setLineDash(op.dashed ? [10, 8] : []);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = op.stroke;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else if (op.kind === "text") {
      ctx.font = op.font;
      ctx.fillStyle = op.color;
      ctx.textAlign = op.align ?? "left";
      ctx.fillText(op.text, op.x, op.y);
    } else if (op.kind === "line") {
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.width;
      ctx.beginPath();
      for (const [i, [x, y]] of op.points.entries()) {
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    } else {
      ctx.fillStyle = DRAWING_PAPER;
      ctx.fillRect(op.x, op.y, op.w, op.h);
      const img = await loadImage(op.src);
      if (img?.naturalWidth) {
        // Contain: a drawing from a phone held upright keeps its shape.
        const scale = Math.min(op.w / img.naturalWidth, op.h / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        ctx.drawImage(img, op.x + (op.w - w) / 2, op.y + (op.h - h) / 2, w, h);
      } else {
        ctx.font = display(28);
        ctx.fillStyle = INK_MUTED;
        ctx.textAlign = "center";
        ctx.fillText(t("finalResults.sheetNoDrawing"), op.x + op.w / 2, op.y + op.h / 2 - 18);
      }
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = INK;
      ctx.beginPath();
      ctx.roundRect(op.x, op.y, op.w, op.h, 10);
      ctx.stroke();
    }
  }

  try {
    // PNG keeps the handwriting crisp; a page too big for that falls back to JPEG.
    for (const [type, quality] of [["image/png"], ["image/jpeg", 0.92], ["image/jpeg", 0.8]] as const) {
      const blob = await toBlob(canvas, type, quality);
      if (blob && blob.size <= MAX_SHEET_BYTES) return blob;
    }
    throw new Error("Game sheet over the size budget");
  } finally {
    // iOS Safari caps the canvas memory of a tab and frees a canvas late: give the pixels back now.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** All the text on the sheet, so the fonts load the glyphs it needs (Kalam ships per script). */
function sheetText(pages: SheetPage[]): string {
  const chars = new Set<string>();
  for (const page of pages) for (const op of page.ops) if (op.kind === "text") for (const c of op.text) chars.add(c);
  return [...chars].join("");
}

/** Paint the sheet and encode each page as an image file. */
export async function renderGameSheet(sheet: GameSheet, date: Date): Promise<File[]> {
  const scratch = document.createElement("canvas").getContext("2d");
  if (!scratch) throw new Error("No 2D canvas");
  const measure: Measure = (text, font) => {
    scratch.font = font;
    return scratch.measureText(text).width;
  };
  // Measuring with a fallback font would give the wrong widths, so load the fonts first.
  const draft = layoutSheet(sheet, measure);
  const sample = sheetText(draft) || "A";
  await Promise.all([display(40), body(30), body(30, true)].map((font) => document.fonts.load(font, sample)));
  await document.fonts.ready;
  const pages = layoutSheet(sheet, measure);

  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0"));
  const stem = `before-the-ink-dries-${day.join("-")}`;
  const files: File[] = [];
  for (const [index, page] of pages.entries()) {
    const blob = await paintPage(page);
    const ext = blob.type === "image/png" ? "png" : "jpg";
    const suffix = pages.length > 1 ? `-${index + 1}` : "";
    files.push(new File([blob], `${stem}${suffix}.${ext}`, { type: blob.type }));
  }
  return files;
}
