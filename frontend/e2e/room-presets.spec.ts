// cspell:ignore Vorlagen Einstellungen wählen erstellen Entspannt Runden raum
import { expect, test } from "@playwright/test";

// German has the longest preset labels; 320 px is the smallest phone on the roadmap.
test.describe("room presets at 320x568 in German", () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, locale: "de-DE" });

  test("presets fit, have 44 px targets and set the settings", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /^einstellungen$/i }).click();
    const nameInput = page.getByPlaceholder("Name wählen");
    await nameInput.fill("Host");
    await nameInput.press("Escape");
    await expect(nameInput).toBeHidden();
    await page.getByRole("button", { name: /raum erstellen/i }).click();
    await expect(page).toHaveURL(/\/rooms\/[A-Z0-9]{6}$/);

    const group = page.getByRole("radiogroup", { name: "Vorlagen" });
    await expect(group).toBeVisible();
    const labels = group.locator("label");
    await expect(labels).toHaveCount(3);
    const docWidth = await page.evaluate(() => document.documentElement.clientWidth);
    for (const label of await labels.all()) {
      const box = await label.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(docWidth);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(docWidth);

    await group.getByText("Entspannt").click();
    await expect(group.getByRole("radio", { name: "Entspannt" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "Runden", exact: true })).toHaveValue("3");
  });
});
