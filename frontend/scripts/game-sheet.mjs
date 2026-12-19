// Renders game sheets in Chromium from made-up games and checks each image against the size
// budget: 3 players x 3 rounds (one drawing missing) and 10 players x 10 rounds (one player
// leaves after round 6). The drawings are dense random scribbles encoded the way the game sends
// them, so they are about as large as a real drawing can be.
// Run `pnpm game-sheet <output dir>` (Playwright Chromium needed). Exits 1 over budget.
// cspell:ignore Chidi Dagny Émile Farah Hana Józef Wiśniewski
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = resolve(process.argv[2] ?? "game-sheets");
const PORT = Number(process.env.GAME_SHEET_PORT ?? 4183);

const server = await createServer({ root, server: { port: PORT, strictPort: true }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch();
let over = false;
try {
  const page = await browser.newPage({ colorScheme: "light" });
  await page.route("**/api/**", (route) => route.abort());
  await page.routeWebSocket(/.*/, () => {});
  await page.goto(`http://localhost:${PORT}/`);
  await mkdir(out, { recursive: true });

  for (const [players, rounds] of [
    [3, 3],
    [10, 10],
  ]) {
    const started = Date.now();
    const files = await page.evaluate(
      async ([players, rounds]) => {
        const { buildGameSheet, renderGameSheet, MAX_SHEET_BYTES } = await import("/src/lib/gameSheet.ts");
        const { encodeDrawing } = await import("/src/lib/drawingImage.ts");
        const { DRAW_PALETTE, DRAWING_PAPER } = await import("/src/config/drawing.ts");

        let seed = players * 1000 + rounds;
        const rand = () => {
          seed = (seed * 1664525 + 1013904223) % 4294967296;
          return seed / 4294967296;
        };
        async function scribble(width, height) {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          for (let s = 0; s < 45; s += 1) {
            ctx.strokeStyle = DRAW_PALETTE[Math.floor(rand() * DRAW_PALETTE.length)];
            ctx.lineWidth = [3, 6, 10, 16][Math.floor(rand() * 4)];
            ctx.beginPath();
            let x = rand() * width;
            let y = rand() * height;
            ctx.moveTo(x, y);
            for (let p = 0; p < 30; p += 1) {
              x = Math.min(width, Math.max(0, x + (rand() - 0.5) * 90));
              y = Math.min(height, Math.max(0, y + (rand() - 0.5) * 90));
              ctx.lineTo(x, y);
            }
            ctx.stroke();
          }
          return encodeDrawing(canvas, DRAWING_PAPER);
        }

        const NAMES = ["Ada", "Bo", "Chidi", "Dagny", "Émile", "Farah", "Gus", "Hana", "Ines", "Józef Wiśniewski"];
        const CARDS = [
          ["Kitchen", ["kettle", "whisk", "toaster", "colander", "teapot", "ladle", "oven mitt", "fridge"]],
          ["At the beach", ["sandcastle", "crab", "parasol", "seagull", "flip-flops", "lighthouse"]],
          ["Weather", ["rainbow", "tornado", "snowman", "lightning", "fog", "hail", "puddle", "sunburn"]],
          ["Garden", ["gnome", "wheelbarrow", "snail", "hose", "scarecrow", "beehive"]],
        ];
        const WILD = ["a sad potato", "my landlord", "spaghetti?", "UFO", "a very tall dog", "the moon", "soup"];
        const ids = Array.from({ length: players }, (_, i) => `player-${i}`);
        const leaver = players >= 10 ? ids[players - 1] : null;
        const drawings = [];
        for (let round = 1; round <= rounds; round += 1) {
          for (const [i, id] of ids.entries()) {
            if (id === leaver && round > 6) continue;
            if (players === 3 && round === 2 && i === 2) continue; // a drawing that never arrived
            const [category, items] = CARDS[(round + i) % CARDS.length];
            const portrait = (round + i) % 4 === 0;
            const guesses = items.slice(0, 5).map((text, k) => (k % 2 ? { text: WILD[(round * i + k) % WILD.length], matched: false } : { text, matched: true }));
            drawings.push({
              playerId: id,
              name: NAMES[i],
              color: `var(--avatar-${(i % 6) + 1})`,
              round,
              drawing: await scribble(portrait ? 600 : 1024, portrait ? 900 : 768),
              category,
              items: items.map((text, k) => ({ text, matched: k % 2 === 0 })),
              guesserId: ids[(i + 1) % players],
              guesses,
            });
          }
        }
        const scores = ids
          .filter((id) => id !== leaver)
          .map((playerId, i) => ({ playerId, playerName: NAMES[i], score: 40 - 3 * i, color: `var(--avatar-${(i % 6) + 1})` }));
        const date = new Date(2026, 11, 19);
        const sheet = buildGameSheet({ scores, drawings, rounds, date, locale: "en" });
        const files = await renderGameSheet(sheet, date);
        return Promise.all(
          files.map(async (file) => {
            const bitmap = await createImageBitmap(file);
            const bytes = new Uint8Array(await file.arrayBuffer());
            let binary = "";
            for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            return { name: file.name, size: file.size, width: bitmap.width, height: bitmap.height, base64: btoa(binary), budget: MAX_SHEET_BYTES };
          }),
        );
      },
      [players, rounds],
    );
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`${players} players x ${rounds} rounds: ${files.length} image(s), ${seconds} s with the drawings`);
    for (const file of files) {
      const path = resolve(out, `${players}x${rounds}-${file.name}`);
      await writeFile(path, Buffer.from(file.base64, "base64"));
      const mb = (file.size / 1024 / 1024).toFixed(2);
      console.log(`  ${path}: ${file.width} x ${file.height} px, ${mb} MB`);
      if (file.size > file.budget) over = true;
    }
  }
} finally {
  await browser.close();
  await server.close();
}
if (over) {
  console.error("An image is over the 8 MB budget.");
  process.exit(1);
}
