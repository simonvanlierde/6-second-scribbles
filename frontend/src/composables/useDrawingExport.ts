/**
 * Save a single drawing as a PNG.
 *
 * New drawings arrive as opaque WebP over the drawing paper colour
 * (lib/drawingImage.ts); older or fallback ones can be transparent PNGs. The
 * paper fill gives those the same background in the exported file.
 *
 * On touch devices that can share files (phones, tablets), the PNG goes to the
 * share sheet, which offers "Save image" and messaging apps. Desktop share
 * sheets (Windows, macOS) have no plain save, so there, and whenever sharing
 * fails, it downloads through a `blob:` URL: iOS Safari ignores `download` on
 * `data:` links.
 */

import { DRAWING_PAPER } from "@/config/drawing";

// Revoking right after click() can cancel the download in some browsers.
const REVOKE_DELAY_MS = 40_000;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load drawing image"));
    img.src = src;
  });
}

async function shareFile(file: File): Promise<boolean> {
  if (!window.matchMedia("(pointer: coarse)").matches || !navigator.canShare?.({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file] });
  } catch (error) {
    // The player closed the sheet: that is their answer, not a reason to download.
    if (error instanceof DOMException && error.name === "AbortError") return true;
    return false;
  }
  return true;
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

export function useDrawingExport() {
  async function exportDrawing(dataUrl: string, filename: string): Promise<void> {
    const img = await loadImage(dataUrl);

    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = DRAWING_PAPER;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;

    if (await shareFile(new File([blob], filename, { type: "image/png" }))) return;
    download(blob, filename);
  }

  return { exportDrawing };
}
