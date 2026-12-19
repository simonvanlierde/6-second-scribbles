import { afterEach, describe, expect, it, vi } from "vitest";

import { encodeDrawing, MAX_DRAWING_CHARS } from "@/lib/drawingImage";

type FakeCanvas = {
  width: number;
  height: number;
  ctx: { fillStyle: string; fillRect: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn> };
  getContext: () => FakeCanvas["ctx"];
  toBlob: ReturnType<typeof vi.fn>;
};

// The fake blob carries the data URL it stands for; this reader hands it back.
class FakeReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  error = null;
  readAsDataURL(blob: { dataUrl: string }) {
    this.result = blob.dataUrl;
    setTimeout(() => this.onload?.());
  }
}

// encode(type, quality, width) returns the data URL a canvas of that width gives.
function stubCanvases(encode: (type: string, quality: number | undefined, width: number) => string): FakeCanvas[] {
  const made: FakeCanvas[] = [];
  vi.spyOn(document, "createElement").mockImplementation(() => {
    const canvas: FakeCanvas = {
      width: 0,
      height: 0,
      ctx: { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() },
      getContext: () => canvas.ctx,
      toBlob: vi.fn((callback: (blob: unknown) => void, type: string, quality?: number) => {
        const dataUrl = encode(type, quality, canvas.width);
        setTimeout(() => callback({ dataUrl }));
      }),
    };
    made.push(canvas);
    return canvas as unknown as HTMLElement;
  });
  vi.stubGlobal("FileReader", FakeReader);
  return made;
}

const source = { width: 2048, height: 2100, toDataURL: vi.fn() } as unknown as HTMLCanvasElement;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("encodeDrawing", () => {
  it("scales a HiDPI canvas to 1024 px and encodes WebP over the background", async () => {
    const made = stubCanvases((type) => `data:${type};base64,small`);

    const result = await encodeDrawing(source, "rgb(255, 255, 255)");

    expect(result).toBe("data:image/webp;base64,small");
    const [canvas] = made;
    expect(canvas?.height).toBe(1024);
    expect(canvas?.width).toBe(999);
    expect(canvas?.ctx.fillStyle).toBe("rgb(255, 255, 255)");
    expect(canvas?.ctx.fillRect.mock.invocationCallOrder[0]).toBeLessThan(
      canvas?.ctx.drawImage.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("steps down quality, then size, until the drawing fits", async () => {
    // Pretend only a canvas at most 640 px wide at quality 0.5 fits.
    stubCanvases((type, quality, width) => {
      const fits = width <= 640 && quality === 0.5;
      return `data:${type};base64,${"x".repeat(fits ? 10 : MAX_DRAWING_CHARS)}`;
    });

    const result = await encodeDrawing(source, "#fff");

    expect(result.length).toBeLessThanOrEqual(MAX_DRAWING_CHARS);
    expect(result.startsWith("data:image/webp")).toBe(true);
  });

  it("uses JPEG where the browser cannot encode WebP", async () => {
    // Safari: asking for WebP returns a PNG.
    stubCanvases((type, quality) =>
      type === "image/jpeg" ? `data:image/jpeg;base64,q${quality}` : "data:image/png;base64,big",
    );

    expect(await encodeDrawing(source, "#fff")).toBe("data:image/jpeg;base64,q0.8");
  });

  it("asks for WebP only once when the browser cannot encode it", async () => {
    const made = stubCanvases((type, _quality, width) => {
      if (type !== "image/jpeg") return "data:image/png;base64,big";
      return `data:image/jpeg;base64,${"x".repeat(width <= 512 ? 10 : MAX_DRAWING_CHARS)}`;
    });

    await encodeDrawing(source, "#fff");

    const webpCalls = made.flatMap((c) => c.toBlob.mock.calls).filter(([, type]) => type === "image/webp");
    expect(webpCalls).toHaveLength(1);
  });

  it("falls back to PNG where the browser can encode neither WebP nor JPEG", async () => {
    stubCanvases(() => "data:image/png;base64,small");

    expect(await encodeDrawing(source, "#fff")).toBe("data:image/png;base64,small");
  });

  it("still steps down a canvas that starts under 1024 px", async () => {
    // A 1x screen: the canvas is already smaller than the first step.
    const small = { width: 900, height: 700, toDataURL: vi.fn() } as unknown as HTMLCanvasElement;
    const made = stubCanvases((type, _quality, width) => {
      return `data:${type};base64,${"x".repeat(width <= 640 ? 10 : MAX_DRAWING_CHARS)}`;
    });

    const result = await encodeDrawing(small, "#fff");

    expect(result.length).toBeLessThan(100);
    // 900 (its own size), 800, then 640; never 1024, which would upscale.
    expect(made.map((c) => c.width)).toEqual([900, 800, 640]);
  });

  it("steps PNG down by size where the browser has no lossy encoder", async () => {
    const made = stubCanvases((_type, _quality, width) => {
      return `data:image/png;base64,${"x".repeat(width <= 512 ? 10 : MAX_DRAWING_CHARS)}`;
    });

    const result = await encodeDrawing(source, "#fff");

    expect(result.startsWith("data:image/png")).toBe(true);
    expect(result.length).toBeLessThan(100);
    // One PNG per size: a lower WebP quality means nothing to a PNG encoder.
    expect(made.map((c) => c.toBlob.mock.calls.filter(([, type]) => type === "image/png").length)).toEqual([
      1, 1, 1, 1,
    ]);
  });

  it("sends the source as PNG when a 2D context is unavailable", async () => {
    vi.spyOn(document, "createElement").mockImplementation(
      () => ({ width: 0, height: 0, getContext: () => null }) as unknown as HTMLElement,
    );
    const fallback = { width: 2048, height: 2100, toDataURL: vi.fn(() => "data:image/png;base64,FULL") };

    // The server rejects it if it is too large, and the player then sees an error.
    expect(await encodeDrawing(fallback as unknown as HTMLCanvasElement, "#fff")).toBe("data:image/png;base64,FULL");
    expect(fallback.toDataURL).toHaveBeenCalledWith("image/png");
  });

  it("encodes synchronously where toBlob gives no blob", async () => {
    const made = stubCanvases(() => "unused");
    vi.spyOn(document, "createElement").mockImplementation(() => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
        toBlob: (callback: (blob: null) => void) => callback(null),
        toDataURL: vi.fn((type: string) => `data:${type};base64,sync`),
      };
      made.push(canvas as unknown as FakeCanvas);
      return canvas as unknown as HTMLElement;
    });

    expect(await encodeDrawing(source, "#fff")).toBe("data:image/webp;base64,sync");
  });

  it("encodes synchronously where reading the blob fails", async () => {
    vi.stubGlobal(
      "FileReader",
      class extends FakeReader {
        override readAsDataURL() {
          setTimeout(() => this.onerror?.());
        }
      },
    );
    vi.spyOn(document, "createElement").mockImplementation(() => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
        toBlob: (callback: (blob: object) => void) => callback({}),
        toDataURL: vi.fn((type: string) => `data:${type};base64,sync`),
      };
      return canvas as unknown as HTMLElement;
    });

    expect(await encodeDrawing(source, "#fff")).toBe("data:image/webp;base64,sync");
  });

  it("returns the smallest attempt when nothing fits", async () => {
    stubCanvases((type, _quality, width) => `data:${type};base64,${"x".repeat(MAX_DRAWING_CHARS + width)}`);

    const result = await encodeDrawing(source, "#fff");

    expect(result.length).toBe("data:image/webp;base64,".length + MAX_DRAWING_CHARS + 374);
  });

  it("encodes the drawing as it was at the call, including a stroke drawn in the same tick", async () => {
    const made = stubCanvases((type) => `data:${type};base64,${"x".repeat(MAX_DRAWING_CHARS)}`);

    const pending = encodeDrawing(source, "#fff");
    // Before any await: the source is already copied, so later strokes cannot leak in or go missing.
    expect(made[0]?.ctx.drawImage).toHaveBeenCalledWith(source, 0, 0, 999, 1024);
    await pending;

    // Every smaller attempt scales that copy, not the live canvas.
    expect(made.length).toBeGreaterThan(1);
    for (const canvas of made.slice(1)) expect(canvas.ctx.drawImage.mock.calls[0]?.[0]).toBe(made[0]);
  });
});
