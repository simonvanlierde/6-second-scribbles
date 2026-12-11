import { expect, type Page, test } from "@playwright/test";

import { expectNoViolations } from "./axe";

// Frontend-only screens (no backend needed): Home, the Settings panel, and the
// design-system page, which renders the full component library (buttons, timer,
// toast, avatars, badges, cards). Each is scanned in both colour schemes since
// contrast differs between them. The in-room screens are in a11y-game.spec.ts,
// which needs the backend.
for (const scheme of ["light", "dark"] as const) {
  test.describe(`Accessibility (axe) — ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("Home has no WCAG A/AA violations", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: /six second scribbles/i })).toBeVisible();
      await expectNoViolations(page);
    });

    test("Settings panel has no WCAG A/AA violations", async ({ page }) => {
      await page.goto("/");
      await page.getByRole("button", { name: /^settings$/i }).click();
      await expect(page.getByPlaceholder(/pick a name/i)).toBeVisible();
      await expectNoViolations(page);
    });

    test("Component library has no WCAG A/AA violations", async ({ page }) => {
      await page.goto("/__ds");
      await expect(page.getByRole("heading", { name: /avatars/i })).toBeVisible();
      await expectNoViolations(page);
    });
  });
}

// One non-English pass: translated strings change label lengths and the page
// language, which axe checks (html-has-lang, valid-lang).
test.describe("Accessibility (axe) — German", () => {
  test.use({ locale: "de-DE" });

  test("Home has no WCAG A/AA violations and lang follows the locale", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    await expect(page.getByRole("heading", { name: /six second scribbles/i })).toBeVisible();
    await expectNoViolations(page);
  });
});

// The disabled primary button is only rendered on /__ds, which the dev server alone serves.
const MIN_TEXT_CONTRAST = 3;

function luminance(rgb: number[]): number {
  const [r = 0, g = 0, b = 0] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: number[], b: number[]): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Resolves any CSS colour to rgb through a canvas pixel, so light-dark() and color-mix() work.
async function colours(page: Page, selector: string): Promise<{ fg: number[]; bg: number[]; opacity: number }> {
  return page.locator(selector).evaluate((el) => {
    const px = (css: string) => {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("no canvas");
      ctx.canvas.width = ctx.canvas.height = 1;
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
    };
    const s = getComputedStyle(el);
    return { fg: px(s.color), bg: px(s.backgroundColor), opacity: Number(s.opacity) };
  });
}

test("a disabled primary button keeps a readable label", async ({ page }) => {
  await page.goto("/__ds");
  const disabled = await colours(page, ".hd-btn--primary:disabled");
  expect(contrast(disabled.fg, disabled.bg)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  expect(disabled.opacity).toBe(1);
});
