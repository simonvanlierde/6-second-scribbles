// The backend drops any WebSocket frame over 64 KiB (ws_max_message_bytes), and
// the data URL travels inside a JSON message, so keep a margin under that.
export const MAX_DRAWING_CHARS = 56 * 1024;

// Longest side, in pixels, of each attempt. The guessing view shows a drawing at
// most about 1000 CSS px wide, so 1024 px is enough; a HiDPI canvas is often
// twice that. Smaller sizes are only used when a dense drawing is over budget.
const SIDES = [1024, 800, 640, 512, 384];
const QUALITIES = [0.8, 0.5];

// Best compression first. Safari cannot encode WebP; JPEG works there because
// the drawing is painted on an opaque background.
const LOSSY_TYPES = ["image/webp", "image/jpeg"];

// toBlob encodes off the main thread where the browser can (Chromium, Firefox);
// one dense drawing took up to four synchronous toDataURL calls, 140 ms on a fast desktop.
function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<string> {
  return new Promise((resolve) => {
    // A rejection would leave the drawing unsent and the player not ready, so both
    // failures fall back to the synchronous path.
    const encodeSync = () => resolve(canvas.toDataURL(type, quality));
    canvas.toBlob(
      (blob) => {
        if (!blob) return encodeSync();
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = encodeSync;
        reader.readAsDataURL(blob);
      },
      type,
      quality,
    );
  });
}

// `unsupported` collects types the browser could not encode, so later attempts
// skip them: each failed request costs a full PNG encode.
async function encodeCanvas(canvas: HTMLCanvasElement, quality: number, unsupported: Set<string>): Promise<string> {
  for (const type of LOSSY_TYPES) {
    if (unsupported.has(type)) continue;
    // A browser that cannot encode a type returns a PNG instead of failing.
    const dataUrl = await encode(canvas, type, quality);
    if (dataUrl.startsWith(`data:${type}`)) return dataUrl;
    unsupported.add(type);
  }
  return encode(canvas, "image/png");
}

function paint(source: CanvasImageSource, width: number, height: number, background: string) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

/**
 * Encode a finished drawing as a data URL that fits in one WebSocket message.
 *
 * The canvas is copied before the first await, so the result is the drawing as it
 * is at the call, whatever happens to `source` while the encode runs.
 * The strokes are painted over `background` (the colour the drawer saw):
 * WebP compresses the alpha channel losslessly, so a transparent image of a
 * busy drawing is about 1.5x the size of an opaque one, and JPEG has no alpha.
 * Tries WebP, then JPEG, then PNG. If nothing fits, the smallest attempt is
 * returned.
 */
export async function encodeDrawing(source: HTMLCanvasElement, background: string): Promise<string> {
  const longest = Math.max(source.width, source.height, 1);
  // A canvas already under a step is tried at its own size first, then smaller.
  const sides = [...new Set(SIDES.map((side) => Math.min(side, longest)))];
  const size = (side: number) =>
    [
      Math.max(1, Math.round((source.width * side) / longest)),
      Math.max(1, Math.round((source.height * side) / longest)),
    ] as const;
  // The snapshot every smaller attempt is scaled from.
  const first = paint(source, ...size(sides[0] ?? longest), background);
  if (!first) return source.toDataURL("image/png");
  const unsupported = new Set<string>();
  let smallest = "";
  for (const side of sides) {
    const canvas = side === sides[0] ? first : paint(first, ...size(side), background);
    if (!canvas) break;

    for (const quality of QUALITIES) {
      const dataUrl = await encodeCanvas(canvas, quality, unsupported);
      if (dataUrl.length <= MAX_DRAWING_CHARS) return dataUrl;
      if (!smallest || dataUrl.length < smallest.length) smallest = dataUrl;
      // PNG ignores quality, so only a smaller size can help.
      if (dataUrl.startsWith("data:image/png")) break;
    }
  }
  return smallest;
}
