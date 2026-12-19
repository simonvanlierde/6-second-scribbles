import { render } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";

import HowToPlayDialog from "@/components/home/HowToPlayDialog.svelte";

describe("HowToPlayDialog", () => {
  it("renders the how-to steps when open", () => {
    const wrapper = render(HowToPlayDialog, {
      props: { open: true },
    });

    expect(wrapper.container.textContent!).toContain("How to play");
    expect(Array.from(wrapper.container.querySelectorAll("li"))).toHaveLength(5);
  });

  it("names no number of seconds without a room's time", () => {
    const wrapper = render(HowToPlayDialog, { props: { open: true } });

    expect(wrapper.container.textContent!).toContain("before the timer runs out");
    expect(wrapper.container.textContent!).not.toMatch(/\d+ seconds/);
  });

  it("uses the time and item count it is given", () => {
    const wrapper = render(HowToPlayDialog, {
      props: { open: true, time: 30, count: 8 },
    });

    expect(wrapper.container.textContent!).toContain("8 items to draw");
    expect(wrapper.container.textContent!).toContain("in 30 seconds");
  });
});
