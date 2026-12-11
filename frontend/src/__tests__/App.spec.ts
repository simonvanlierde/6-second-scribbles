import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";

import App from "@/App.svelte";
import { useAnnouncer } from "@/composables/useAnnouncer.svelte";

const route = vi.hoisted(() => ({ name: "home", params: {} as Record<string, string> }));
vi.mock("@/router", () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }) }));
// The room view's chunk never arrives, so the loading state must carry the page.
vi.mock("@/views/RoomView.svelte", () => new Promise(() => {}));

vi.mock("@/stores/auth.svelte", () => ({
  useAuthStore: () => ({ bootstrap: vi.fn(), currentUser: null }),
}));

describe("App", () => {
  it("reads announcements out through one polite live region", async () => {
    useAnnouncer().message = "";
    const { container } = render(App);
    const region = container.querySelector("[role=status][aria-atomic=true]")!;
    expect(region.textContent).toBe("");

    useAnnouncer().announce("Round 2: guessing");
    await tick();
    await tick();

    expect(region.textContent).toBe("Round 2: guessing");
  });

  it("shows the logo and a loading status while a view's code downloads", async () => {
    route.name = "room";
    route.params = { roomCode: "ABC123" };
    const { container } = render(App);
    await tick();

    const loading = container.querySelector(".view-loading")!;
    expect(loading.getAttribute("role")).toBe("status");
    expect(loading.textContent).toContain("Loading…");
    expect(loading.querySelector(".hd-logo")).not.toBeNull();
    route.name = "home";
    route.params = {};
  });
});
