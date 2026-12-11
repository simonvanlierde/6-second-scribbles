import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";

import App from "@/App.svelte";
import { useAnnouncer } from "@/composables/useAnnouncer.svelte";

const route = vi.hoisted(() => ({ name: "home", params: {} as Record<string, string> }));
vi.mock("@/router", () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }) }));
// The room view's chunk never arrives, so the loading state must carry the page.
vi.mock("@/views/RoomView.svelte", () => new Promise(() => {}));
// The design-system chunk fails to download, as after a deploy or offline.
vi.mock("@/views/DesignSystemView.svelte", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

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

  it("offers a retry instead of a blank page when a view's code fails to download", async () => {
    route.name = "design-system";
    const { container, findByRole } = render(App);

    const alert = await findByRole("alert");
    expect(alert.textContent).toContain("Failed to connect");
    expect(alert.querySelector("button")!.textContent).toContain("Retry");
    expect(container.querySelector(".hd-logo")).not.toBeNull();
    route.name = "home";
  });
});
