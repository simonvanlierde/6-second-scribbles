import { expect, type Page, test } from "@playwright/test";

// The name now lives in the Settings panel (opened from the gear), not on Home.
async function setPlayerName(page: Page, name: string) {
  await page.getByRole("button", { name: /^settings$/i }).click();
  const nameInput = page.getByPlaceholder(/pick a name/i);
  await nameInput.fill(name);
  await nameInput.press("Escape");
  await expect(nameInput).toBeHidden();
}

async function createRoom(page: Page, playerName = "Test Player") {
  await page.goto("/");
  await setPlayerName(page, playerName);
  await page.getByRole("button", { name: /create room/i }).click();
  await expect(page).toHaveURL(/\/rooms\/[A-Z0-9]{6}$/);

  const roomCode = page.url().split("/rooms/")[1];
  if (!roomCode) throw new Error("Expected room code in URL");
  return roomCode;
}

test.describe("Waiting room", () => {
  test("create room lands on the lobby with the generated room code", async ({ page }) => {
    const roomCode = await createRoom(page);

    await expect(page.getByRole("button", { name: /leave room/i })).toBeVisible();
    await expect(page.getByRole("button", { name: `Room code ${roomCode}` })).toBeVisible();
    await expect(page.getByRole("heading", { name: /players/i })).toBeVisible();
  });

  test("joining a room uppercases typed room codes before navigation", async ({ page }) => {
    const hostPage = await page.context().newPage();
    const roomCode = await createRoom(hostPage);

    await page.goto("/");
    await setPlayerName(page, "Joiner");
    await page.locator("input.hd-input--code").fill(roomCode.toLowerCase());
    await page.getByRole("button", { name: /join room/i }).click();

    await expect(page).toHaveURL(new RegExp(`/rooms/${roomCode}$`));
    await hostPage.close();
  });

  test("back dialog can be cancelled without leaving the room", async ({ browser, page }) => {
    const roomCode = await createRoom(page);

    // The host only gets a confirmation when someone else is in the room.
    const joinerContext = await browser.newContext();
    const joiner = await joinerContext.newPage();
    await joiner.goto("/");
    await setPlayerName(joiner, "Joiner");
    await joiner.locator("input.hd-input--code").fill(roomCode);
    await joiner.getByRole("button", { name: /join room/i }).click();
    await expect(page.getByRole("heading", { name: /players \(2\)/i })).toBeVisible();

    await page.getByRole("button", { name: /leave room/i }).click();
    await expect(page.getByText(/leave room\?/i)).toBeVisible();
    await page.getByRole("button", { name: /^stay$/i }).click();

    await expect(page).toHaveURL(new RegExp(`/rooms/${roomCode}$`));
    await expect(page.getByRole("button", { name: /leave room/i })).toBeVisible();
    await joinerContext.close();
  });

  test("a host alone in the room leaves without a confirmation", async ({ page }) => {
    await createRoom(page);

    await page.getByRole("button", { name: /leave room/i }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { name: /six second scribbles/i })).toBeVisible();
  });

  test("local drawpad toggle hides and shows the shared canvas", async ({ page }) => {
    await createRoom(page);

    const canvas = page.locator(".drawpad-canvas canvas");
    await expect(canvas).toBeVisible();

    await page.getByRole("button", { name: /hide my pad/i }).click();
    await expect(canvas).toBeHidden();

    await page.getByRole("button", { name: /show my pad/i }).click();
    await expect(canvas).toBeVisible();
  });
});

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
]) {
  test.describe(`lone host on a ${viewport.width}x${viewport.height} phone`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("sees Invite as the main action without scrolling", async ({ page }) => {
      await createRoom(page, "Host");

      const invite = page.locator(".lobby-invite");
      await expect(invite).toHaveClass(/hd-btn--primary/);
      await expect(invite).toBeInViewport({ ratio: 1 });
      expect((await invite.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await expect(page.locator(".lobby-main__start")).toBeDisabled();
    });
  });
}
