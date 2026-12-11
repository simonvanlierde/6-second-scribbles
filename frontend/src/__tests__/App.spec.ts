import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";

import App from "@/App.svelte";
import { useAnnouncer } from "@/composables/useAnnouncer.svelte";
import { useGameConnection } from "@/composables/useGameConnection.svelte";
import { PROTOCOL_VERSION } from "@/generated/protocol";

const route = vi.hoisted(() => ({ name: "home", params: {} as Record<string, string> }));
vi.mock("@/router", () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }) }));
// The room view's chunk never arrives, so the loading state must carry the page.
vi.mock("@/views/RoomView.svelte", () => new Promise(() => {}));
// The design-system chunk fails to download, as after a deploy or offline.
vi.mock("@/views/DesignSystemView.svelte", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

// Just enough socket for useGameConnection: the test opens it and pushes messages.
class MockWebSocket {
  static OPEN = 1;
  static last: MockWebSocket;
  readyState = MockWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    MockWebSocket.last = this;
  }
  send() {}
  close() {}
}

describe("App", () => {
  it("asks the server for no account or session on load", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    render(App);
    await tick();
    await tick();

    const urls = fetchSpy.mock.calls.map(([input]) => String(input));
    expect(urls.filter((url) => /\/api\/(me|auth)\b/.test(url))).toEqual([]);
    fetchSpy.mockRestore();
  });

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

  it("reads the update banner out once through the live region, since the banner itself is not one", async () => {
    vi.stubGlobal("WebSocket", MockWebSocket);
    vi.spyOn(console, "error").mockImplementation(() => {}); // the newer room_state fails this bundle's schema
    useAnnouncer().message = "";
    const { container } = render(App);
    const connection = useGameConnection();
    connection.connect("ROOM01");
    MockWebSocket.last.onopen?.();
    const newerRoomState = { type: "room_state", protocolVersion: PROTOCOL_VERSION + 1 };
    MockWebSocket.last.onmessage?.({ data: JSON.stringify(newerRoomState) } as MessageEvent);
    await tick();
    await tick();

    const banner = container.querySelector(".reconnect-banner")!;
    expect(banner.textContent).toContain("A new version is ready");
    expect(banner.hasAttribute("role")).toBe(false);
    expect(useAnnouncer().message).toBe("A new version is ready");

    // A reconnect hides the banner and shows it again; it has been read out already.
    useAnnouncer().message = "";
    connection.connectionStatus = "reconnecting";
    await tick();
    connection.connectionStatus = "connected";
    await tick();
    await tick();
    expect(container.querySelector(".reconnect-banner")).not.toBeNull();
    expect(useAnnouncer().message).toBe("");

    connection.disconnect();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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
