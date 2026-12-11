import { readFileSync } from "node:fs";
import process from "node:process";
import { type Browser, expect, type Page, test } from "@playwright/test";

// Serve every page with the production Content-Security-Policy, so the test
// fails if the policy blocks the share or blob: download path. Only against the
// production build (CI): the policy's `style-src 'self'` blocks the <style> tags
// the Vite dev server injects, so a local run checks the save flow without it.
const APPLY_CSP = Boolean(process.env.CI);
const CSP = /Content-Security-Policy "([^"]+)"/.exec(
  readFileSync(new URL("../Caddyfile", import.meta.url), "utf8"),
)?.[1];

// A page fulfilled by the test counts as public, so Chromium's local network
// access checks would block its WebSocket to the loopback backend.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });

type SharedFile = { name: string; type: string; size: number };

async function openPlayer(browser: Browser, name: string, canShareFiles: boolean): Promise<Page> {
  if (!CSP) throw new Error("No Content-Security-Policy in the Caddyfile");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  if (APPLY_CSP) {
    await context.route("**/*", async (route) => {
      if (!route.request().isNavigationRequest()) return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": CSP } });
    });
  }
  await context.addInitScript((shareable: boolean) => {
    const shared: SharedFile[] = [];
    Object.assign(window, { sharedFiles: shared });
    if (!shareable) {
      // Chromium on Linux has no Web Share API, but make the download path explicit.
      Reflect.deleteProperty(Navigator.prototype, "canShare");
      Reflect.deleteProperty(Navigator.prototype, "share");
      return;
    }
    Object.assign(Navigator.prototype, {
      canShare: (data: ShareData) => Boolean(data.files?.length),
      share: async (data: ShareData) => {
        for (const f of data.files ?? []) shared.push({ name: f.name, type: f.type, size: f.size });
      },
    });
  }, canShareFiles);

  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: /^settings$/i }).click();
  const nameInput = page.getByPlaceholder(/pick a name/i);
  await nameInput.fill(name);
  await nameInput.press("Escape");
  await expect(nameInput).toBeHidden();
  return page;
}

async function scribble(page: Page) {
  const canvas = page.locator(".drawing-phase canvas");
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Expected the drawing canvas to have a size");
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.7, { steps: 10 });
  await page.mouse.up();
}

test("players save a drawing from the final results under the production CSP", async ({ browser }) => {
  test.setTimeout(90_000);
  const host = await openPlayer(browser, "Host", false);
  await host.getByRole("button", { name: /create room/i }).click();
  await expect(host).toHaveURL(/\/rooms\/[A-Z0-9]{6}$/);
  const roomCode = host.url().split("/rooms/")[1] ?? "";

  const guest = await openPlayer(browser, "Guest", true);
  await guest.locator("input.hd-input--code").fill(roomCode);
  await guest.getByRole("button", { name: /join room/i }).click();
  await expect(host.getByRole("heading", { name: /players \(2\)/i })).toBeVisible();

  const rounds = host.getByRole("textbox", { name: /^rounds$/i });
  const fewer = host.getByRole("button", { name: /decrease rounds/i });
  while ((await rounds.inputValue()) !== "1") await fewer.click();
  await host.getByRole("button", { name: /start game/i }).click();

  for (const page of [host, guest]) {
    await expect(page.getByRole("button", { name: /^finish$/i }).first()).toBeVisible({ timeout: 10_000 });
    await scribble(page);
    await page
      .getByRole("button", { name: /^finish$/i })
      .first()
      .click();
  }
  for (const page of [host, guest]) {
    await page.getByRole("textbox", { name: /guess 1/i }).fill("cat");
    await page.getByRole("button", { name: /submit guesses/i }).click();
  }

  const saveGuest = host.getByRole("button", { name: "Save Guest’s drawing" });
  await expect(saveGuest).toBeVisible({ timeout: 40_000 });
  const box = await saveGuest.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);

  // Desktop and Linux: a blob: URL download with the PNG.
  const [download] = await Promise.all([host.waitForEvent("download"), saveGuest.click()]);
  expect(download.suggestedFilename()).toBe("scribble-guest-r1.png");
  const bytes = readFileSync((await download.path()) ?? "");
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");

  // Phones: the PNG goes to the share sheet instead.
  const saveHost = guest.getByRole("button", { name: "Save Host’s drawing" });
  await expect(saveHost).toBeVisible({ timeout: 40_000 });
  await saveHost.click();
  await expect
    .poll(() => guest.evaluate(() => (window as unknown as { sharedFiles: SharedFile[] }).sharedFiles))
    .toEqual([{ name: "scribble-host-r1.png", type: "image/png", size: expect.any(Number) }]);
});
