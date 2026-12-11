import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import RoomCodeChip from "@/components/ui/RoomCodeChip.svelte";

describe("RoomCodeChip", () => {
  it("shows the code as plain text without onclick", () => {
    const w = render(RoomCodeChip, { props: { code: "ABC123" } });
    expect(w.container.querySelector("button")).toBeNull();
    expect(w.container.querySelector(".room-code-chip__value")?.textContent).toBe("ABC123");
  });

  it("is a copy button with onclick", async () => {
    const onclick = vi.fn();
    const w = render(RoomCodeChip, { props: { code: "ABC123", onclick } });
    await fireEvent.click(w.getByRole("button"));
    expect(onclick).toHaveBeenCalledOnce();
  });
});
