// cspell:ignore Raum beitreten Schnellstart
import { expect, type Page, test } from "@playwright/test";

// Phone widths from the roadmap: the smallest phone, and a 390 px phone with the
// software keyboard open (about 500 px of height left).
const SIZES = [
  { width: 320, height: 568 },
  { width: 390, height: 500 },
];

// The backend is not needed: the room status call is answered here.
async function mockRoom(page: Page, status: object = { exists: true, players: 2, game_phase: "lobby" }) {
  await page.route("**/api/rooms/*/status", (route) => route.fulfill({ json: status }));
}

// The name lives in the Settings panel, and Join on Home needs one.
async function setPlayerName(page: Page, name: string) {
  await page.getByRole("button", { name: /^settings$/i }).click();
  const nameInput = page.getByPlaceholder(/pick a name/i);
  await nameInput.fill(name);
  await nameInput.press("Escape");
  await expect(nameInput).toBeHidden();
}

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });

    test("room code input is tuned for phones and its placeholder fits", async ({ page }) => {
      await page.goto("/");
      const code = page.locator("input.hd-input--code");
      await expect(code).toHaveAttribute("autocapitalize", "characters");
      await expect(code).toHaveAttribute("autocorrect", "off");
      await expect(code).toHaveAttribute("spellcheck", "false");
      await expect(code).toHaveAttribute("autocomplete", "off");
      // Measure the placeholder text in the placeholder's own font against the input's content box.
      const { need, room } = await code.evaluate((el: HTMLInputElement) => {
        const s = getComputedStyle(el, "::placeholder");
        const probe = document.createElement("span");
        probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${s.font};letter-spacing:${s.letterSpacing};text-transform:${s.textTransform}`;
        probe.textContent = el.placeholder;
        document.body.append(probe);
        const need = probe.getBoundingClientRect().width;
        probe.remove();
        const cs = getComputedStyle(el);
        return { need, room: el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) };
      });
      expect(need).toBeLessThanOrEqual(room);
    });

    test("join works with a lowercase code and Enter", async ({ page }) => {
      await mockRoom(page);
      await page.goto("/");
      await setPlayerName(page, "Ann");
      const code = page.locator("input.hd-input--code");
      await code.fill("abc123");
      await code.press("Enter");
      await expect(page).toHaveURL(/\/rooms\/ABC123$/);
    });

    test("an unknown room is refused on Home", async ({ page }) => {
      await mockRoom(page, { exists: false });
      await page.goto("/");
      await setPlayerName(page, "Ann");
      await page.locator("input.hd-input--code").fill("zzzzzz");
      await page.getByRole("button", { name: /join room/i }).click();
      await expect(page.getByText(/doesn't exist/i)).toBeVisible();
      await expect(page).toHaveURL(/\/$/);
    });

    test("name field focused: Join stays visible, no overflow, an empty name is explained on Join", async ({
      page,
    }) => {
      await mockRoom(page);
      await page.goto("/rooms/abc123");
      const join = page.getByRole("button", { name: /join room/i });
      const name = page.getByRole("textbox", { name: "Your name", exact: true });
      await name.focus();
      await expect(join).toBeEnabled();
      await expect(join).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

      const hint = page.locator("#join-hint");
      await expect(hint).toHaveCount(0);
      await join.click();
      await expect(hint).toBeInViewport();
      await expect(hint).toHaveText(/name to join/i);
      await expect(name).toBeFocused();
      await expect(name).toHaveAttribute("aria-describedby", "join-hint");

      await name.fill("Ann");
      await expect(hint).toHaveCount(0);
      await expect(join).toBeInViewport({ ratio: 1 });
    });

    test("an invalid code shows no join form", async ({ page }) => {
      await page.goto("/rooms/bad");
      await expect(page.getByRole("heading", { name: /invalid room code/i })).toBeVisible();
      await expect(page.getByRole("button", { name: /join room/i })).toHaveCount(0);
    });
  });
}

test.describe("home fits a phone before any scrolling, pitch included", () => {
  // German has the longest pitch.
  test.use({ hasTouch: true, isMobile: true, locale: "de-DE" });

  test("320x568: the room code field and Join are on screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/");
    await expect(page.locator(".home-pitch")).toBeVisible();
    await expect(page.locator("input.hd-input--code")).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: /raum beitreten/i })).toBeInViewport({ ratio: 1 });
  });

  test("390x844: Quick play is on screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("button", { name: /schnellstart/i })).toBeInViewport({ ratio: 1 });
  });
});

test.describe("invite page fits a phone before any scrolling", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("320x568: Join is on screen with an empty name", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await mockRoom(page);
    await page.goto("/rooms/abc123");
    await expect(page.getByRole("button", { name: /join room/i })).toBeInViewport({ ratio: 1 });
  });

  test("390x844: the name field sits in the top half", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockRoom(page);
    await page.goto("/rooms/abc123");
    // By role: the closed Settings panel holds a hidden input with the same aria-label.
    const name = page.getByRole("textbox", { name: "Your name", exact: true });
    await expect(name).toBeVisible();
    expect((await name.boundingBox())!.y).toBeLessThanOrEqual(420);
  });
});

test("a slow room view shows the logo and Loading, never a blank page", async ({ page }) => {
  await mockRoom(page);
  await page.route(/RoomView/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });
  await page.goto("/rooms/abc123", { waitUntil: "domcontentloaded" });
  const loading = page.getByRole("status").filter({ hasText: /loading/i });
  await expect(loading).toBeVisible({ timeout: 300 });
  await expect(loading.locator(".hd-logo")).toBeVisible();
  await expect(page.getByRole("heading", { name: /join room ABC123/i })).toBeVisible({ timeout: 10_000 });
  await expect(loading).toHaveCount(0);
});
