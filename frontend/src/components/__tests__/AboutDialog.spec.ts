// cspell:ignore multijoueur Inspiré Créé s’ouvre dans nouvel onglet
import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, expect, it } from "vitest";
import AboutDialog from "@/components/home/AboutDialog.svelte";
import { setLocale } from "@/i18n";

afterEach(async () => {
  await setLocale("en");
});

it("renders translated attribution and preserves links when the locale changes", async () => {
  await setLocale("en");
  const { container } = render(AboutDialog, { open: true });
  const paragraph = container.querySelector(".about-credit");
  if (!paragraph) throw new Error("About attribution is missing");
  expect(paragraph.textContent).toContain("A multiplayer web version of");
  expect(paragraph.textContent).toContain("by Gamely Games");
  expect(paragraph.textContent).toContain("Inspired by");

  await setLocale("fr");
  await tick();
  expect(paragraph.textContent).toContain("Une version Web multijoueur de");
  expect(paragraph.textContent).toContain("par Gamely Games");
  expect(paragraph.textContent).toContain("Inspiré par");
  expect([...paragraph.querySelectorAll("a")].map((link) => [link.textContent?.trim(), link.href])).toEqual([
    ["Six Second Scribbles (s’ouvre dans un nouvel onglet)", "https://gamelygames.com/products/six-second-scribbles"],
    [
      "Oliver Culley de Lange's solo version (s’ouvre dans un nouvel onglet)",
      "https://github.com/OliverCulleyDeLange/6ss",
    ],
  ]);
  expect(paragraph.textContent).not.toMatch(/\{(?:original|inspiration)\}/);
  expect(
    [...container.querySelectorAll(".about-links a")].map((link) => [
      link.textContent?.trim(),
      link.getAttribute("href"),
    ]),
  ).toEqual([
    ["Créé par Simon van Lierde (s’ouvre dans un nouvel onglet)", "https://simonvanlierde.com"],
    ["Code source (s’ouvre dans un nouvel onglet)", "https://github.com/simonvanlierde/6-second-scribbles"],
    [
      "Licence MIT (s’ouvre dans un nouvel onglet)",
      "https://github.com/simonvanlierde/6-second-scribbles/blob/main/LICENSE",
    ],
  ]);
});

it("closes with Close and tells screen readers each link opens a new tab", async () => {
  await setLocale("en");
  const { container, getByRole } = render(AboutDialog, { open: true });
  expect(getByRole("button", { name: "Close" })).toBeTruthy();
  const links = [...container.querySelectorAll("a")];
  expect(links).toHaveLength(5);
  for (const link of links) {
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.querySelector(".sr-only")?.textContent).toBe("(opens in a new tab)");
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  }
});
