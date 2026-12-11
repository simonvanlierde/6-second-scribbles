import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";

import { expectNoViolations } from "./axe";

type Screen = { width: number; height: number };

// The drawing screen on portrait phones: the smallest supported screen, an iPhone SE in Safari
// with its toolbars showing, a short Android phone and a common one.
const SMALLEST = { width: 320, height: 568 };
const IPHONE_SE_SAFARI = { width: 375, height: 553 };
const SHORT_PHONE = { width: 390, height: 664 };
const PHONE = { width: 390, height: 844 };
const MIN_CANVAS = 260;
// How much canvas a player sees on entering the round, between the header and Finish, where the
// whole canvas cannot fit.
const MIN_CANVAS_IN_VIEW = 200;

// Ten long German compound words.
// cspell:disable
const LONG_PROMPTS = [
  "Donaudampfschifffahrtsgesellschaft",
  "Rindfleischetikettierungsüberwachung",
  "Kraftfahrzeughaftpflichtversicherung",
  "Hochgeschwindigkeitszugstrecke",
  "Weihnachtsbaumschmuckverkäuferin",
  "Straßenbahnhaltestellenhäuschen",
  "Handschuhschneeballwerfer",
  "Feuerwehrleiterwagenführer",
  "Zahnbürstenaufbewahrungsbecher",
  "Schifffahrtskapitänsmütze",
];
// cspell:enable

type Theme = "light" | "dark";
type Locale = "en" | "de";

const LABELS = {
  en: {
    settings: /^settings$/i,
    name: /pick a name/i,
    create: /create room/i,
    join: /join room/i,
    players: /players \(2\)/i,
    start: /start game/i,
  },
  // cspell:disable
  de: {
    settings: /^einstellungen$/i,
    name: /name wählen/i,
    create: /raum erstellen/i,
    join: /raum beitreten/i,
    players: /spieler \(2\)/i,
    start: /spiel starten/i,
  },
  // cspell:enable
} as const;

/** Opens a room with two players and starts the game; returns both in the drawing phase. */
async function startDrawing(
  browser: Browser,
  screen: Screen,
  {
    theme = "light",
    locale = "en",
    longPrompts = false,
    mobile = true,
  }: { theme?: Theme; locale?: Locale; longPrompts?: boolean; mobile?: boolean } = {},
): Promise<{ host: Page; guest: Page }> {
  const options = { viewport: screen, hasTouch: mobile, isMobile: mobile, locale: locale === "de" ? "de-DE" : "en-US" };
  const labels = LABELS[locale];
  const open = async (name: string) => {
    const page = await (await browser.newContext(options)).newPage();
    await page.addInitScript((value) => localStorage.setItem("ds:theme", value), theme);
    if (longPrompts) {
      // Swap every prompt list the server sends for ten long ones.
      await page.routeWebSocket(/\/ws\//, (ws) => {
        const server = ws.connectToServer();
        ws.onMessage((message) => {
          server.send(message);
        });
        server.onMessage((message) => {
          ws.send(
            typeof message === "string"
              ? message.replace(/"items":\[[^\]]*\]/g, `"items":${JSON.stringify(LONG_PROMPTS)}`)
              : message,
          );
        });
      });
    }
    await page.goto("/");
    await page.getByRole("button", { name: labels.settings }).click();
    const nameInput = page.getByPlaceholder(labels.name);
    await nameInput.fill(name);
    await nameInput.press("Escape");
    await expect(nameInput).toBeHidden();
    return page;
  };

  const host = await open("Host");
  await host.getByRole("button", { name: labels.create }).click();
  await expect(host).toHaveURL(/\/rooms\/[A-Z0-9]{6}$/);
  const roomCode = host.url().split("/rooms/")[1] ?? "";
  const guest = await open("Guest");
  await guest.locator("input.hd-input--code").fill(roomCode);
  await guest.getByRole("button", { name: labels.join }).click();
  await expect(host.getByRole("heading", { name: labels.players })).toBeVisible();
  await host.getByRole("button", { name: labels.start }).click();
  await expect(host.locator(".category-card__item").first()).toBeVisible();
  await expect(guest.locator(".category-card__item").first()).toBeVisible();
  return { host, guest };
}

async function canvasHeight(page: Page): Promise<number> {
  return Math.round(
    (await page.locator(".canvas-stage canvas").evaluate((el) => el.getBoundingClientRect().height)) ?? 0,
  );
}

async function expectNoHorizontalScroll(page: Page) {
  // The prompt chips on short phones scroll sideways inside their own row on purpose: the row
  // itself must fit, the chips in it may run past the edge.
  const overflow = await page.evaluate(() =>
    Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      ...[...document.querySelectorAll("main, main *:not(.category-card__list *)")].map(
        (el) => el.getBoundingClientRect().right - window.innerWidth,
      ),
    ),
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Scrolls an element into view inside whatever scrolls, and checks that it ends up on screen. */
async function expectReachable(locator: ReturnType<Page["locator"]>) {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeInViewport({ ratio: 0.99 });
}

async function expectScreenFits(page: Page, screen: Screen) {
  expect(await canvasHeight(page)).toBeGreaterThanOrEqual(MIN_CANVAS);
  await expectNoHorizontalScroll(page);
  const finish = page.locator(".drawing-phase__finish-mobile");
  await expect(finish).toBeInViewport({ ratio: 1 });

  const items = page.locator(".category-card__item");
  expect(await items.count()).toBe(10);
  for (const item of await items.all()) await expectReachable(item);

  await expect(page.locator(".toolbar .brush")).toHaveCount(4);
  for (const control of await page.locator(".toolbar .swatch, .toolbar .brush, .toolbar button.hd-icon-btn").all()) {
    await expectReachable(control);
  }
  // The persistent Finish button covers nothing it should not: it stays on screen after all that scrolling.
  await expect(finish).toBeInViewport({ ratio: 1 });
  expect(page.viewportSize()).toEqual(screen);
}

/** The canvas on screen as the round opens: how much of it shows between the header and Finish. */
function canvasInView(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect();
    const canvas = rect(".canvas-stage canvas");
    const finish = rect(".drawing-phase__finish-mobile");
    const header = rect(".game-header");
    return {
      visible: Math.min(canvas.bottom, finish.top) - Math.max(canvas.top, header.bottom),
      height: canvas.height,
    };
  });
}

/** Draws one stroke across the canvas centre with real touch events (Chromium only), as a finger would. */
async function touchStroke(page: Page) {
  const box = await page.locator(".canvas-stage canvas").boundingBox();
  if (!box) throw new Error("Expected a canvas");
  const session = await page.context().newCDPSession(page);
  const point = (fx: number, fy: number) => [{ x: box.x + box.width * fx, y: box.y + box.height * fy }];
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(0.3, 0.35) });
  for (let step = 1; step <= 10; step++) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: point(0.3 + step * 0.04, 0.35 + step * 0.03),
    });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

function inkedPixels(page: Page): Promise<number> {
  return page.locator(".canvas-stage canvas").evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
    let count = 0;
    for (let index = 3; index < data.length; index += 4) if ((data[index] ?? 0) > 0) count++;
    return count;
  });
}

/** Counts the pixels of a received drawing that are not the blank paper. */
function inkOnPaper(image: Locator): Promise<number> {
  return image.evaluate(async (el) => {
    const img = el as HTMLImageElement;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) return 0;
    context.drawImage(img, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    // The paper is near-white; the default pen is near-black.
    for (let index = 0; index < data.length; index += 4) if ((data[index] ?? 255) < 128) count++;
    return count;
  });
}

function scrollPositions(page: Page): Promise<number[]> {
  return page.evaluate(() => [window.scrollY, document.querySelector(".drawing-phase__body")?.scrollTop ?? 0]);
}

// Each phone once in each theme; the dark runs use the German interface and ten long German prompts.
const IN_VIEW = [
  { screen: SMALLEST, whole: false },
  { screen: IPHONE_SE_SAFARI, whole: false },
  { screen: SHORT_PHONE, whole: true },
  { screen: PHONE, whole: true },
];
const RUNS = [
  { theme: "light", locale: "en", longPrompts: false },
  { theme: "dark", locale: "de", longPrompts: true },
] as const;

for (const { screen, whole } of IN_VIEW) {
  for (const run of RUNS) {
    const label = `${screen.width}x${screen.height} ${run.theme} ${run.locale}`;
    test(`${label}: the canvas is in view without scrolling, and prompts and toolbar fit`, async ({ browser }) => {
      test.setTimeout(60_000);
      const { host } = await startDrawing(browser, screen, run);
      await expect(host.locator(".category-card__text").first()).toHaveText(
        run.longPrompts ? (LONG_PROMPTS[0] ?? "") : /\S/,
      );
      expect(await scrollPositions(host)).toEqual([0, 0]);
      const inView = await canvasInView(host);
      // Where the whole canvas fits, all of it shows; elsewhere enough to draw on.
      expect(inView.visible).toBeGreaterThanOrEqual(whole ? inView.height - 0.5 : MIN_CANVAS_IN_VIEW);
      await expectNoViolations(host);

      await expectScreenFits(host, screen);
      // A prompt can be ticked off by touch and by keyboard, and the tick shows.
      const items = host.locator(".category-card__item");
      await items.first().tap();
      await expect(items.first()).toHaveAttribute("aria-pressed", "true");
      await items.nth(1).focus();
      await host.keyboard.press("Space");
      await expect(items.nth(1)).toHaveAttribute("aria-pressed", "true");
      await expect(host.locator(".category-card__item--done")).toHaveCount(2);

      // Tab brings each prompt fully into view, also one that peeks in at the edge of the row.
      await host.locator(".category-card__list").evaluate((list) => list.scrollTo(0, 0));
      await items.first().focus();
      for (let index = 1; index < 10; index++) {
        await host.keyboard.press("Tab");
        await expect(items.nth(index)).toBeFocused();
        await expect(items.nth(index)).toBeInViewport({ ratio: 0.99 });
      }
    });
  }
}

test("a touch stroke on a short phone draws without scrolling and reaches the guesser", async ({ browser }) => {
  test.setTimeout(60_000);
  const { host, guest } = await startDrawing(browser, IPHONE_SE_SAFARI);
  const before = await scrollPositions(host);
  await touchStroke(host);
  expect(await inkedPixels(host)).toBeGreaterThan(0);
  expect(await scrollPositions(host)).toEqual(before);

  for (const page of [host, guest]) await page.locator(".drawing-phase__finish-mobile").click();
  const drawing = guest.locator("img.drawing-frame__img");
  await expect(drawing).toBeVisible({ timeout: 15_000 });
  expect(await inkOnPaper(drawing)).toBeGreaterThan(0);
});

/** Fails when the round label runs under the timer pill. */
async function expectRoundClearOfTimer(page: Page) {
  const [round, timer] = await Promise.all([
    page.locator(".game-header__round").boundingBox(),
    page.locator(".game-header__timer").boundingBox(),
  ]);
  if (!round || !timer) throw new Error("Expected the round label and the timer");
  const overlapX = Math.min(round.x + round.width, timer.x + timer.width) - Math.max(round.x, timer.x);
  const overlapY = Math.min(round.y + round.height, timer.y + timer.height) - Math.max(round.y, timer.y);
  expect(Math.min(overlapX, overlapY), "round label and timer intersect").toBeLessThanOrEqual(0);
}

for (const locale of ["en", "de"] as const) {
  test(`320x568 ${locale}: the round label clears the timer while drawing and guessing`, async ({ browser }) => {
    test.setTimeout(60_000);
    const { host, guest } = await startDrawing(browser, SMALLEST, { locale });
    await expectRoundClearOfTimer(host);
    for (const page of [host, guest]) await page.locator(".drawing-phase__finish-mobile").click();
    await expect(host.locator("img.drawing-frame__img")).toBeVisible({ timeout: 15_000 });
    await expectRoundClearOfTimer(host);
  });
}

test("resizing keeps the strokes", async ({ browser }) => {
  test.setTimeout(60_000);
  const { host } = await startDrawing(browser, PHONE);
  await touchStroke(host);
  expect(await inkedPixels(host)).toBeGreaterThan(0);
  // Landscape and back, as a rotated phone does.
  await host.setViewportSize({ width: PHONE.height, height: PHONE.width });
  await host.setViewportSize(PHONE);
  await expect.poll(() => inkedPixels(host)).toBeGreaterThan(0);
});

// Larger screens keep the post-it hint and the prompt list: the sideways chip row is for short phones.
const LARGE = [
  { screen: { width: 1280, height: 720 }, finish: ".drawing-phase__finish-desktop" },
  { screen: { width: 768, height: 1024 }, finish: ".drawing-phase__finish-mobile" },
];
for (const { screen, finish } of LARGE) {
  test(`${screen.width}x${screen.height}: the post-it hint and prompt list stay`, async ({ browser }) => {
    test.setTimeout(60_000);
    const { host } = await startDrawing(browser, screen, { mobile: false });
    // The button is slightly rotated, so a sub-pixel corner can fall outside the sidebar's clip.
    await expect(host.locator(finish)).toBeInViewport({ ratio: 0.99 });
    await expect(host.locator(".drawing-phase__hint")).toBeVisible();
    await expect(host.locator(".category-card__hint")).toBeHidden();
    const list = host.locator(".category-card__list");
    expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    expect(await canvasHeight(host)).toBeGreaterThanOrEqual(MIN_CANVAS);
  });
}
