import { type Browser, type BrowserContextOptions, expect, type Page, test } from "@playwright/test";

import { expectNoViolations } from "./axe";

// The in-room screens, which need the backend: kept out of a11y.spec.ts, whose CI
// job (playwright.a11y.config.ts) runs the frontend alone.

const SETUPS = [
  { label: "1280x720 light", options: { colorScheme: "light", viewport: { width: 1280, height: 720 } } },
  {
    label: "390x844 dark phone",
    options: { colorScheme: "dark", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  },
] satisfies { label: string; options: BrowserContextOptions }[];

async function openPage(browser: Browser, options: BrowserContextOptions, path: string): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await page.goto(path);
  return page;
}

// The first drawing a spectator sees starts within the first screen.
async function expectDrawingOnFirstScreen(page: Page): Promise<void> {
  const first = page.locator(".thumb__img").first();
  await expect(first).toBeVisible({ timeout: 10_000 });
  const box = await first.boundingBox();
  expect(box?.y ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
}

// Round results open on the wall: the first drawing near the top, whole within the first screen,
// and a phone's reaction buttons on one row.
async function expectWallFirst(page: Page): Promise<void> {
  // Let the entrance finish first: a tile caught mid-fade fails axe's contrast check.
  await page
    .locator(".reveal__cell")
    .evaluateAll((cells) => Promise.all(cells.flatMap((cell) => cell.getAnimations().map((a) => a.finished))));
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  const first = await page.locator(".reveal .thumb__stage").first().boundingBox();
  expect(first?.y ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(viewport.width < 600 ? 300 : 400);
  expect((first?.y ?? 0) + (first?.height ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(viewport.height);
  const pad = await page
    .getByRole("group", { name: /reactions to/i })
    .first()
    .boundingBox();
  expect(pad?.height ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(52);
}

async function openPlayer(browser: Browser, options: BrowserContextOptions, name: string): Promise<Page> {
  const page = await openPage(browser, options, "/");
  await page.getByRole("button", { name: /^settings$/i }).click();
  const nameInput = page.getByPlaceholder(/pick a name/i);
  await nameInput.fill(name);
  await nameInput.press("Escape");
  await expect(nameInput).toBeHidden();
  return page;
}

// One one-round game per setup, scanned at each screen as players and a spectator reach it.
for (const { label, options } of SETUPS) {
  test(`room screens have no WCAG A/AA violations — ${label}`, async ({ browser }) => {
    test.setTimeout(150_000);

    await test.step("room not found", async () => {
      const page = await openPage(browser, options, "/rooms/ZZZZZZ");
      await expect(page.getByRole("heading", { name: /room not found/i })).toBeVisible({ timeout: 10_000 });
      await expectNoViolations(page);
      await page.context().close();
    });

    const host = await openPlayer(browser, options, "Host");
    await host.getByRole("button", { name: /create room/i }).click();
    await expect(host).toHaveURL(/\/rooms\/[A-Z0-9]{6}$/);
    const roomCode = host.url().split("/rooms/")[1] ?? "";

    const guest = await openPlayer(browser, options, "Guest");
    await guest.locator("input.hd-input--code").fill(roomCode);
    await guest.getByRole("button", { name: /join room/i }).click();
    await expect(host.getByRole("heading", { name: /players \(2\)/i })).toBeVisible();

    const decrease = host.getByRole("button", { name: "Decrease Rounds" });
    while (!(await decrease.isDisabled())) await decrease.click();
    await expect(guest.getByText(/^1 rounds$/i)).toBeVisible();

    // A visitor with no saved name opens the invite link.
    const spectator = await openPage(browser, options, `/rooms/${roomCode}`);
    await test.step("room access, empty name", async () => {
      // Join stays enabled; an empty submit shows the reason, and that error state is scanned too.
      await spectator.getByRole("button", { name: /join room/i }).click();
      await expect(spectator.getByText("Enter your name to join")).toBeVisible();
      await expectNoViolations(spectator);
    });

    await test.step("lobby", async () => {
      await expectNoViolations(host);
      await expectNoViolations(guest);
    });

    await host.getByRole("button", { name: /start game/i }).click();
    await expect(host.getByRole("button", { name: /^finish$/i }).first()).toBeVisible({ timeout: 10_000 });
    await spectator.reload();
    await spectator.getByRole("textbox").fill("Watcher");
    await spectator.getByRole("button", { name: /watch room/i }).click();

    await test.step("drawing", async () => {
      for (const page of [host, guest]) {
        await expect(page.getByRole("button", { name: /^finish$/i }).first()).toBeVisible({ timeout: 10_000 });
        await expectNoViolations(page);
      }
      await expect(spectator.getByRole("heading", { name: /drawing round/i })).toBeVisible({ timeout: 10_000 });
      await expect(spectator.getByRole("status").filter({ hasText: /0 of 2 finished/i })).toBeVisible();
      await expectNoViolations(spectator);
    });

    for (const page of [host, guest]) {
      await page
        .getByRole("button", { name: /^finish$/i })
        .first()
        .click();
    }
    await test.step("guessing", async () => {
      for (const page of [host, guest]) {
        await expect(page.getByRole("button", { name: /submit guesses/i })).toBeVisible({ timeout: 15_000 });
        await expectNoViolations(page);
      }
      await expect(spectator.getByRole("heading", { name: /guessing round/i })).toBeVisible({ timeout: 10_000 });
      await expect(spectator.getByRole("img", { name: /guest's drawing/i })).toBeVisible();
      await expectNoViolations(spectator);
    });

    for (const page of [host, guest]) {
      await page.getByRole("textbox", { name: /guess 1/i }).fill("cat");
      await page.getByRole("button", { name: /submit guesses/i }).click();
    }
    await test.step("round results", async () => {
      for (const page of [host, guest]) {
        await expect(page.getByRole("heading", { name: /round 1 results/i })).toBeVisible({ timeout: 15_000 });
        await expectWallFirst(page);
        await expectNoViolations(page);
      }
      await expect(spectator.getByRole("heading", { name: /round results/i })).toBeVisible({ timeout: 10_000 });
      await expectDrawingOnFirstScreen(spectator);
      await expect(spectator.getByRole("group", { name: /reactions to/i })).toHaveCount(0);
      await expectNoViolations(spectator);
    });

    // The last round's results stay up for the server's game_complete delay before the final screen.
    await test.step("final results", async () => {
      for (const page of [host, guest]) {
        await expect(page.getByRole("heading", { name: /game over/i })).toBeVisible({ timeout: 30_000 });
        await expectNoViolations(page);
      }
      // The settings gear sits on the header's centre line, not across its bottom edge.
      const header = await host.locator(".game-header").boundingBox();
      const gear = await host.getByRole("button", { name: /^settings$/i }).boundingBox();
      if (!header || !gear) throw new Error("Expected the header and its settings button");
      expect(Math.abs(gear.y + gear.height / 2 - (header.y + header.height / 2))).toBeLessThanOrEqual(2);
      await expect(spectator.getByRole("heading", { level: 1, name: /game over/i })).toBeVisible({ timeout: 10_000 });
      await expectDrawingOnFirstScreen(spectator);
      const leave = await spectator.getByRole("button", { name: /leave room/i }).boundingBox();
      expect(leave?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expectNoViolations(spectator);
    });
  });
}
