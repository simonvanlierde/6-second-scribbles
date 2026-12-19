import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveFiles, useDrawingExport } from "@/composables/useDrawingExport";
import { DRAWING_PAPER } from "@/config/drawing";

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 400;
  naturalHeight = 300;
  #src = "";
  set src(value: string) {
    this.#src = value;
    // Resolve asynchronously, like a real image load.
    queueMicrotask(() => this.onload?.());
  }
  get src() {
    return this.#src;
  }
}

const png = new Blob(["png"], { type: "image/png" });
let ctx: { fillStyle: string; fillRect: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn> };
let canvas: { width: number; height: number; getContext: () => typeof ctx; toBlob: (cb: (b: Blob) => void) => void };
let anchor: { href: string; download: string; click: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Image", FakeImage);
  ctx = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
  canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: (cb) => cb(png) };
  anchor = { href: "", download: "", click: vi.fn() };
  vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    if (tag === "canvas") return canvas as unknown as HTMLCanvasElement;
    if (tag === "a") return anchor as unknown as HTMLAnchorElement;
    throw new Error(`unexpected element: ${tag}`);
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:drawing");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubShare(canShare: boolean, share: () => Promise<void>, pointer: "coarse" | "fine" = "coarse") {
  const shareMock = vi.fn(share);
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) => ({ matches: query === `(pointer: ${pointer})` }) as MediaQueryList,
  );
  vi.stubGlobal("navigator", { ...navigator, canShare: () => canShare, share: shareMock });
  return shareMock;
}

describe("useDrawingExport", () => {
  it("puts the paper colour under the drawing at the image's size", async () => {
    await useDrawingExport().exportDrawing("data:image/png;base64,IN", "scribble-alice-r2.png");

    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(300);
    expect(ctx.fillStyle).toBe(DRAWING_PAPER);
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 400, 300);
    expect(ctx.fillRect.mock.invocationCallOrder[0]).toBeLessThan(ctx.drawImage.mock.invocationCallOrder[0]!);
  });

  it("hands the PNG to the share sheet where files can be shared", async () => {
    const share = stubShare(true, () => Promise.resolve());

    await useDrawingExport().exportDrawing("data:image/png;base64,IN", "scribble-alice-r2.png");

    const file = (share.mock.calls[0] as unknown as [{ files: File[] }])[0].files[0]!;
    expect(file.name).toBe("scribble-alice-r2.png");
    expect(file.type).toBe("image/png");
    expect(anchor.click).not.toHaveBeenCalled();
  });

  it("does nothing more when the player closes the share sheet", async () => {
    stubShare(true, () => Promise.reject(new DOMException("closed", "AbortError")));

    await useDrawingExport().exportDrawing("data:image/png;base64,IN", "scribble-alice-r2.png");

    expect(anchor.click).not.toHaveBeenCalled();
  });

  it.each([
    ["no Web Share API", undefined],
    ["files not shareable", () => stubShare(false, () => Promise.resolve())],
    ["share refused", () => stubShare(true, () => Promise.reject(new DOMException("no", "NotAllowedError")))],
    // Desktop share sheets (Windows, macOS) offer no plain "save to file".
    ["a mouse as the main pointer", () => stubShare(true, () => Promise.resolve(), "fine")],
  ])("downloads through a blob: URL with %s", async (_case, setup) => {
    setup?.();

    await useDrawingExport().exportDrawing("data:image/png;base64,IN", "scribble-alice-r2.png");

    expect(URL.createObjectURL).toHaveBeenCalledWith(
      expect.objectContaining({ name: "scribble-alice-r2.png", size: png.size }),
    );
    expect(anchor.href).toBe("blob:drawing");
    expect(anchor.download).toBe("scribble-alice-r2.png");
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:drawing");
  });

  describe("saveFiles", () => {
    const files = ["sheet-1.png", "sheet-2.png"].map((name) => new File([png], name, { type: "image/png" }));

    it("shares several images at once", async () => {
      const share = stubShare(true, () => Promise.resolve());
      expect(await saveFiles(files)).toBe("shared");
      expect(share).toHaveBeenCalledWith({ files });
      expect(anchor.click).not.toHaveBeenCalled();
    });

    it("downloads each one where files cannot be shared", async () => {
      stubShare(false, () => Promise.resolve());
      expect(await saveFiles(files)).toBe("unavailable");
      expect(anchor.click).toHaveBeenCalledTimes(2);
      expect(anchor.download).toBe("sheet-2.png");
    });

    it.each([
      ["cancelled", "AbortError"],
      // The tap's activation ran out during a long paint: the caller asks for a fresh tap.
      ["refused", "NotAllowedError"],
    ])("reports %s and downloads nothing on %s", async (outcome, name) => {
      stubShare(true, () => Promise.reject(new DOMException("no", name)));
      expect(await saveFiles(files)).toBe(outcome);
      expect(anchor.click).not.toHaveBeenCalled();
    });
  });
});
