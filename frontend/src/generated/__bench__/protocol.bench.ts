// Run with `pnpm exec vitest bench --run src/generated/__bench__`.
import "@/lib/zodConfig";
import { test } from "vitest";
import { ServerEventSchema } from "@/generated/protocol";

const points = Array.from({ length: 40 }, (_, i) => i * 7);
const batch = JSON.stringify({
  type: "draw_stroke_batch",
  fragments: Array.from({ length: 9 }, (_, i) => ({
    playerId: `p${i % 3}`,
    stroke: { color: "#1f2937", width: 4, points },
    strokeStart: i % 3 === 0,
  })),
});

const players = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `Player ${i}`, score: i * 10 }));
const drawing = `data:image/webp;base64,${"A".repeat(4000)}`;
const roomState = JSON.stringify({
  type: "room_state",
  players,
  hostId: "p0",
  gamePhase: "round_results",
  difficulty: "medium",
  currentRound: 1,
  maxRounds: 3,
  drawings: Object.fromEntries(players.map((player) => [player.id, drawing])),
  padVisibility: true,
  isPrivate: false,
  defaultLocale: "en",
});

test("parse a server event", async ({ bench }) => {
  await bench.compare(
    bench("draw_stroke_batch, 9 fragments", () => {
      ServerEventSchema.parse(JSON.parse(batch));
    }),
    bench("room_state, 10 drawings", () => {
      ServerEventSchema.parse(JSON.parse(roomState));
    }),
  );
});
