// Screenshots of the comps: node comps/shoot.mjs <outdir> [only-name-substring]
import { chromium } from "@playwright/test";

const base = "http://127.0.0.1:20384/comps/";
const out = process.argv[2];
const only = process.argv[3];
const rec = "frame=a&word=a&tilt=1&timer=a&ink=1";
const sizes = { phone: [390, 844], desk: [1280, 720] };
const shots = [];

for (const theme of ["light", "dark"]) {
  for (const [sz, [w, h]] of Object.entries(sizes)) {
    shots.push([`01-drawing-${w}x${h}-${theme}`, `drawing.html?${rec}&t=7&theme=${theme}`, w, h]);
    shots.push([`02-wall-${w}x${h}-${theme}`, `wall.html?${rec}&theme=${theme}`, w, h]);
    shots.push([`00-today-drawing-${w}x${h}-${theme}`, `drawing.html?frame=none&timer=none&ink=0&t=7&theme=${theme}`, w, h]);
    shots.push([`00-today-wall-${w}x${h}-${theme}`, `wall.html?frame=none&word=none&tilt=0&theme=${theme}`, w, h]);
  }
  const cmp = (name, page, a, la, b, lb, w, h) =>
    shots.push([
      `${name}-${theme}`,
      `compare.html?page=${page}&w=${w}&h=${h}&a=${encodeURIComponent(`${a}&theme=${theme}`)}&la=${encodeURIComponent(la)}&b=${encodeURIComponent(`${b}&theme=${theme}`)}&lb=${encodeURIComponent(lb)}`,
      w * 2 + 120,
      h + 70,
    ]);
  cmp("10-frame-A-vs-B-drawing-390", "drawing.html", "frame=a&timer=a&ink=1&t=7", "Frame A: one marker pass", "frame=b&timer=a&ink=1&t=7", "Frame B: sticker + pencil overdraw", 390, 844);
  cmp("11-frame-A-vs-B-wall-390", "wall.html", "frame=a&word=a&tilt=1", "Frame A: one marker pass", "frame=b&word=a&tilt=1", "Frame B: sticker + pencil overdraw", 390, 844);
  cmp("12-word-A-vs-B-wall-390", "wall.html", "frame=a&word=a&tilt=1", "Word A: highlighter label on the tile", "frame=a&word=b&tilt=1", "Word B: caption under the tile", 390, 844);
  cmp("13-tilt-1-vs-2-wall-1280", "wall.html", "frame=a&word=a&tilt=1", "Tilt 1: up to 1 deg", "frame=a&word=a&tilt=2", "Tilt 2: up to 2 deg", 1280, 720);
  shots.push([`14-timer-frames-and-ink-${theme}`, `timer.html?timer=none&ink=0&theme=${theme}`, 1100, 620]);
}

const browser = await chromium.launch();
for (const [name, url, w, h] of shots) {
  if (only && !name.includes(only)) continue;
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto(base + url, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${name}.png` });
  await page.close();
}
await browser.close();
