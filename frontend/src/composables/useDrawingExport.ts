/**
 * Save a single drawing as a PNG, and share or download any finished images.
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

/**
 * What became of a save: shared (or the share sheet was closed: cancelled), downloaded
 * because this device cannot share files (unavailable), or refused because the tap that
 * started it is too long ago. Only "refused" asks for more: a fresh tap can share the same files.
 */
export type SaveOutcome = "shared" | "cancelled" | "refused" | "unavailable";

async function shareFiles(files: File[]): Promise<SaveOutcome> {
  if (!window.matchMedia("(pointer: coarse)").matches || !navigator.canShare?.({ files })) return "unavailable";
  try {
    await navigator.share({ files });
  } catch (error) {
    // The player closed the sheet: that is their answer, not a reason to download.
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    // Sharing needs a recent tap; a long paint before this call uses that up.
    if (error instanceof DOMException && error.name === "NotAllowedError") return "refused";
    throw error;
  }
  return "shared";
}

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

/** Offer the images to the share sheet on a phone, else download each one. Nothing leaves the device otherwise. */
export async function saveFiles(files: File[]): Promise<SaveOutcome> {
  const outcome = await shareFiles(files);
  if (outcome === "unavailable") for (const file of files) download(file);
  return outcome;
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

    const file = new File([blob], filename, { type: "image/png" });
    // One drawing paints fast, so a refused or failed share is not worth a second tap: download it.
    const outcome = await saveFiles([file]).catch(() => "refused" as const);
    if (outcome === "refused") download(file);
  }

  return { exportDrawing };
}
