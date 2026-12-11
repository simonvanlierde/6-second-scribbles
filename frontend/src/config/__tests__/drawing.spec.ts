// cspell:ignore Machado Oliveira Fernandes deutan protan tritan
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { BRUSH_SIZE_NAMES, BRUSH_SIZES, DRAW_COLOR_NAMES, DRAW_PALETTE, DRAWING_PAPER } from "@/config/drawing";
import en from "@/locales/en.json";

// Read from disk: Vitest stubs CSS imports, `?raw` included.
const tokens = readFileSync(resolve(__dirname, "../../styles/tokens.css"), "utf8");

type Rgb = [number, number, number];
type Matrix = [Rgb, Rgb, Rgb];

// Machado, Oliveira and Fernandes (2009) simulation matrices at full severity, on linear RGB.
const CVD: Record<string, Matrix> = {
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
// OKLab distance; 0.02 is about one just-noticeable difference, so 0.1 is five of them.
const MIN_DELTA_E = 0.1;

const linear = (hex: string): Rgb =>
  [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;

const simulate = (c: Rgb, m: Matrix): Rgb =>
  m.map((row) => Math.min(1, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2]))) as Rgb;

function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const deltaE = (a: string, b: string, m: Matrix) => {
  const [x, y] = [oklab(simulate(linear(a), m)), oklab(simulate(linear(b), m))];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

const luminance = (hex: string) => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** The light and dark values of a `light-dark()` colour token in styles/tokens.css. */
function token(name: string): [string, string] {
  const match = tokens.match(new RegExp(`${name}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`, "i"));
  if (!match?.[1] || !match[2]) throw new Error(`No light-dark() token ${name}`);
  return [match[1], match[2]];
}

const pairs = DRAW_PALETTE.flatMap((a, i) => DRAW_PALETTE.slice(i + 1).map((b) => [a, b] as const));

describe("pen palette", () => {
  it.each(Object.keys(CVD))("keeps every pen pair apart for %s colour blindness", (kind) => {
    const m = CVD[kind] as Matrix;
    const tooClose = pairs.filter(([a, b]) => deltaE(a, b, m) < MIN_DELTA_E);
    expect(tooClose).toEqual([]);
  });

  it("keeps every pen but white visible on the drawing paper for each colour blindness", () => {
    for (const m of Object.values(CVD)) {
      for (const pen of DRAW_PALETTE.filter((c) => c !== "#ffffff")) {
        expect(deltaE(pen, DRAWING_PAPER, m), pen).toBeGreaterThanOrEqual(MIN_DELTA_E);
      }
    }
  });

  it("keeps the white pen", () => {
    expect(DRAW_PALETTE).toContain("#ffffff");
  });

  it("names every pen and brush size in the locale files", () => {
    const keys = [...DRAW_PALETTE.map((c) => DRAW_COLOR_NAMES[c]), ...BRUSH_SIZES.map((s) => BRUSH_SIZE_NAMES[s])];
    for (const key of keys) expect(en).toHaveProperty([key as string]);
  });

  it("offers four brush sizes, the largest a fat marker", () => {
    expect(BRUSH_SIZES).toHaveLength(4);
    expect(Math.max(...BRUSH_SIZES)).toBeGreaterThanOrEqual(16);
  });

  // The swatch border is --color-ink and the toolbar sits on --color-paper (drawing screen)
  // or --color-card (lobby doodle); the border is what outlines the white pen.
  it.each([0, 1])("gives swatch borders 3:1 against the toolbar in theme %i (0 light, 1 dark)", (theme) => {
    const ink = token("--color-ink")[theme] as string;
    for (const surface of ["--color-paper", "--color-card"]) {
      expect(contrast(ink, token(surface)[theme] as string), surface).toBeGreaterThanOrEqual(3);
    }
  });
});
