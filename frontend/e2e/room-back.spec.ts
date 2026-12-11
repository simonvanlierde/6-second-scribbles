import { expect, type Page, test } from "@playwright/test";

async function setPlayerName(page: Page, name: string) {
  await page.getByRole("button", { name: /^settings$/i }).click();
  const nameInput = page.getByPlaceholder(/pick a name/i);
  await nameInput.fill(name);
  await nameInput.press("Escape");
  await expect(nameInput).toBeHidden();
}

test("browser Back leaves the room and Forward asks to join again", async ({ browser, page }) => {
  await page.goto("/");
  await setPlayerName(page, "Host");
  await page.getByRole("button", { name: /create room/i }).click();
  await expect(page).toHaveURL(/\/rooms\/[A-Z0-9]{6}$/);
  const roomCode = page.url().split("/rooms/")[1]!;

  const joinerContext = await browser.newContext();
  const joiner = await joinerContext.newPage();
  await joiner.goto("/");
  await setPlayerName(joiner, "Joiner");
  await joiner.locator("input.hd-input--code").fill(roomCode);
  await joiner.getByRole("button", { name: /join room/i }).click();
  await expect(page.getByRole("heading", { name: /players \(2\)/i })).toBeVisible();
  // The join connects before the lazy room view loads: Back before it mounts has no
  // view to unmount, so wait for the joiner's lobby first.
  await expect(joiner.getByRole("heading", { name: /players \(2\)/i })).toBeVisible();

  await joiner.goBack();
  await expect(joiner).toHaveURL("/");
  // The leave is sent on Back, so the host's roster drops the seat at once
  // rather than after the idle timeout.
  await expect(page.getByRole("heading", { name: /players \(1\)/i })).toBeVisible();

  await joiner.goForward();
  await expect(joiner).toHaveURL(new RegExp(`/rooms/${roomCode}$`));
  await expect(joiner.getByRole("button", { name: /^join room$/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /players \(1\)/i })).toBeVisible();
  await joinerContext.close();
});
