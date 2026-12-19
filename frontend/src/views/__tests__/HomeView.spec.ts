import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import en from "@/locales/en.json";
import HomeView from "@/views/HomeView.svelte";
import indexHtml from "../../../index.html?raw";

describe("HomeView", () => {
  it("renders the home create/join panel", () => {
    const wrapper = render(HomeView);

    expect(wrapper.container.textContent).toContain("Before the Ink Dries");
    expect(wrapper.container.querySelector(".home-main")).not.toBeNull();
  });

  it("says what the game is and credits the original", () => {
    const wrapper = render(HomeView);

    expect(wrapper.container.querySelector(".home-tagline")?.textContent).toBe("Is that a horse?");
    expect(wrapper.container.querySelector(".home-pitch")?.textContent).toBe(
      "Get a category, scribble as many of its words as you can before time runs out, then guess your friends' drawings. Free, no sign-up.",
    );
    expect(wrapper.container.querySelector(".home-credit")?.textContent).toBe(
      "Inspired by Six Second Scribbles by Hazel Reynolds (Gamely Games)",
    );
  });

  it("opens the footer dialogs", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    HTMLDialogElement.prototype.close = vi.fn();

    const wrapper = render(HomeView);

    const [howToPlay, about] = Array.from(wrapper.container.querySelectorAll(".home-footer__link"));
    await fireEvent.click(howToPlay!);
    await fireEvent.click(about!);

    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(2);
  });

  it("puts the pitch in the page description and the link preview", () => {
    expect(indexHtml).toContain(`<meta name="description" content="${en["home.pitch"]}">`);
    expect(indexHtml).toContain(`<meta property="og:description" content="${en["home.pitch"]}">`);
  });
});
