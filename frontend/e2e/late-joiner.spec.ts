import { type Browser, expect, type Page, test } from "@playwright/test";

async function player(browser: Browser, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/");
  await page.getByRole("button", { name: /^settings$/i }).click();
  const nameInput = page.getByPlaceholder(/pick a name/i);
  await nameInput.fill(name);
  await nameInput.press("Escape");
  await expect(nameInput).toBeHidden();
  return page;
}
test("a player who arrives mid-round watches it, then joins at the round results", async ({ browser }) => {
  test.setTimeout(90_000);
  const host = await player(browser, "Host");
  await host.getByRole("button", { name: /create room/i }).click();
  await expect(host).toHaveURL(/\/rooms\/[A-Z0-9]{6}$/);
  const code = host.url().split("/rooms/")[1] ?? "";
  const guest = await player(browser, "Guest");
  await guest.locator("input.hd-input--code").fill(code);
  await guest.getByRole("button", { name: /join room/i }).click();
  await expect(host.getByRole("heading", { name: /players \(2\)/i })).toBeVisible();
  const late = await player(browser, "Late");
  await host.getByRole("button", { name: /start game/i }).click();
  await expect(host.getByRole("button", { name: /^finish$/i }).first()).toBeVisible({ timeout: 10_000 });
  await late.locator("input.hd-input--code").fill(code);
  await late.getByRole("button", { name: /join room/i }).click();
  await expect(late.getByText(/watching live/i)).toBeVisible({ timeout: 10_000 });
  await expect(late.locator("button.join-btn")).toHaveCount(0);
  for (const p of [host, guest])
    await p
      .getByRole("button", { name: /^finish$/i })
      .first()
      .click();
  for (const p of [host, guest]) {
    await expect(p.getByRole("button", { name: /submit guesses/i })).toBeVisible({ timeout: 15_000 });
    await p.getByRole("textbox", { name: /guess 1/i }).fill("cat");
    await p.getByRole("button", { name: /submit guesses/i }).click();
  }
  await expect(host.getByRole("heading", { name: /round 1 results/i })).toBeVisible({ timeout: 15_000 });
  await late.getByRole("button", { name: /^join room$/i }).click();
  await expect(host.locator(".standings__name", { hasText: "Late" })).toBeVisible({ timeout: 10_000 });
  await expect(late.getByRole("heading", { name: /round 1 results/i })).toBeVisible({ timeout: 10_000 });
});
