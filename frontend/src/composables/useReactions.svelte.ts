import type { ServerEventOf } from "@/generated/protocol";

export type ReactionKey = ServerEventOf<"reaction_received">["reactionKey"];

export const REACTION_EMOJI: Record<ReactionKey, string> = {
  laugh: "😂",
  shock: "😱",
  art: "🎨",
  "mind-blown": "🤯",
  think: "🤔",
};

/** The reactions in the order the pad and the counts show them. */
export const REACTION_KEYS = Object.keys(REACTION_EMOJI) as ReactionKey[];

type Counts = Record<ReactionKey, number>;
type ReactionsState = Record<string, Counts>;

const state = $state<ReactionsState>({});

/** At most this many emoji float at once across the wall, so a flood of reactions cannot stall a phone. */
export const MAX_BURSTS = 12;
/** How long one burst lives; matches the `reaction-burst` keyframes in DrawingRevealGrid. */
export const BURST_MS = 900;

export type Burst = { id: number; targetId: string; key: ReactionKey };

const bursts = $state<Burst[]>([]);
let nextBurstId = 0;

function spawnBurst(targetId: string, key: ReactionKey): void {
  if (bursts.length >= MAX_BURSTS || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const id = nextBurstId++;
  bursts.push({ id, targetId, key });
  setTimeout(() => {
    const index = bursts.findIndex((b) => b.id === id);
    if (index >= 0) bursts.splice(index, 1);
  }, BURST_MS);
}

function emptyCounts(): Counts {
  return { laugh: 0, shock: 0, art: 0, "mind-blown": 0, think: 0 };
}

export function useReactions() {
  function add(targetId: string, key: ReactionKey): void {
    if (!state[targetId]) state[targetId] = emptyCounts();
    state[targetId][key] += 1;
    spawnBurst(targetId, key);
  }

  function burstsFor(targetId: string): Burst[] {
    return bursts.filter((b) => b.targetId === targetId);
  }

  function countsFor(targetId: string): Counts {
    return state[targetId] ?? emptyCounts();
  }

  function clear(): void {
    for (const k of Object.keys(state)) delete state[k];
    bursts.length = 0;
  }

  return { add, countsFor, burstsFor, clear };
}
