// cspell:ignore Okabe
// Fixed pen palette — drawing colours must be theme-independent so the exported
// PNG looks the same for every viewer regardless of light/dark mode. The red, green
// and orange are Okabe–Ito hues, so every pair stays apart for colour-blind players
// (the threshold lives in __tests__/drawing.spec.ts).
export const DRAW_PALETTE = ["#2d2d2d", "#ffffff", "#d55e00", "#2d5da1", "#009e73", "#e69f00"] as const;
// The drawing surface is always this light paper, in both themes, for the same
// reason. Keep in sync with --color-drawing-paper in styles/tokens.css.
export const DRAWING_PAPER = "#fdfbf7";
// 16 is the fat marker, wide enough for a finger on a phone.
export const BRUSH_SIZES = [3, 6, 10, 16] as const;
// The lobby doodle sends points as flat x, y pairs, each a fraction of the pad's
// width or height from 0 to PAD_SCALE, so a stroke lands in the same place on every
// pad size. Matches PAD_SCALE in backend/app/rooms/protocol.py.
export const PAD_SCALE = 10_000;
// The lobby doodle's caps, as the server keeps them (MAX_LOBBY_STROKES, MAX_STROKE_POINTS and
// MAX_LOBBY_POINTS in backend/app/rooms/manager.py); points count x, y pairs.
export const LOBBY_MAX_STROKES = 500;
export const LOBBY_MAX_STROKE_POINTS = 4000;
export const LOBBY_MAX_POINTS = 20_000;

// i18n keys that name each pen colour and brush size for screen readers.
export const DRAW_COLOR_NAMES: Record<string, string> = {
  "#2d2d2d": "colors.black",
  "#ffffff": "colors.white",
  "#d55e00": "colors.red",
  "#2d5da1": "colors.blue",
  "#009e73": "colors.green",
  "#e69f00": "colors.orange",
};
export const BRUSH_SIZE_NAMES: Record<number, string> = {
  3: "drawing.brushSmall",
  6: "drawing.brushMedium",
  10: "drawing.brushLarge",
  16: "drawing.brushMarker",
};
