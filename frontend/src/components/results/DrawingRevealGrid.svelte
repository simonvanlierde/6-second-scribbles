<script lang="ts">
import DrawingThumbnail from "@/components/results/DrawingThumbnail.svelte";
import RevealCaption from "@/components/results/RevealCaption.svelte";
import HdReactionPad from "@/components/ui/HdReactionPad.svelte";
import { useGameConnection } from "@/composables/useGameConnection.svelte";
import { REACTION_EMOJI, REACTION_KEYS, type ReactionKey, useReactions } from "@/composables/useReactions.svelte";
import { t } from "@/i18n";
import { useGameStore } from "@/stores/game.svelte";

// Readonly hides the reaction pad: spectators watch the reveal but cannot react.
let { readonly = false }: { readonly?: boolean } = $props();

const store = useGameStore();
const { send } = useGameConnection();
const reactions = useReactions();
const captionIdPrefix = $props.id();

let drawings = $derived.by(() => store.playersList.filter((p) => p.drawing));

function badgesFor(drawingId: string) {
  const counts = reactions.countsFor(drawingId);
  return REACTION_KEYS.filter((key) => counts[key] > 0).map((key) => ({
    key,
    emoji: REACTION_EMOJI[key],
    count: counts[key],
  }));
}

// Server echoes the reaction back to everyone (sender included), so we do not
// optimistically update local counts here — they update on `reaction_received`.
function react(drawingId: string, key: ReactionKey): void {
  send({ type: "reaction_send", drawingId, reactionKey: key });
}
</script>

<section class="reveal">
  <h2 class="reveal__title">{t("roundResults.revealTitle")}</h2>
  {#if drawings.length}
    <div class="reveal__grid">
      {#each drawings as player, index (player.id)}
        {@const reveal = store.lastReveal.find((entry) => entry.playerId === player.id)}
        <div class="reveal__cell" style:--reveal-index={index}>
          <DrawingThumbnail
            drawing={player.drawing}
            name={player.name}
            color={player.color}
            alt={t("roundResults.drawingAlt", { name: player.name })}
            describedby={reveal?.category ? `${captionIdPrefix}-${player.id}` : undefined}
          >
            {#if badgesFor(player.id).length}
              <ul class="reveal__badges">
                {#each badgesFor(player.id) as badge (badge.key)}
                  <li class="reveal__badge">
                    <span aria-hidden="true">{badge.emoji}</span>
                    <span class="reveal__badge-count">{badge.count}</span>
                  </li>
                {/each}
              </ul>
            {/if}
            {#each reactions.burstsFor(player.id) as burst (burst.id)}
              <!-- Decoration only: the badge count above already says what changed. -->
              <span class="reveal__burst" aria-hidden="true" style:--burst-x={`${15 + ((burst.id * 37) % 70)}%`}
                >{REACTION_EMOJI[burst.key]}</span
              >
            {/each}
          </DrawingThumbnail>
          <RevealCaption {reveal} id={`${captionIdPrefix}-${player.id}`} />
          {#if !readonly}
            <HdReactionPad
              name={player.name}
              onreact={(event) => {
                react(player.id, event);
              }}
            ></HdReactionPad>
          {/if}
        </div>
      {/each}
    </div>
  {:else}
    <p class="reveal__empty">{t("roundResults.noDrawings")}</p>
  {/if}
</section>

<style>
.reveal__title {
  margin: 0 0 var(--space-3);
  font-size: var(--text-heading-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--color-ink);
}
.reveal__grid {
  display: grid;
  /* The 15.5 rem floor keeps the five 44 px reaction buttons on one row, so a 390 px phone
     shows one big drawing per row. auto-fit lets two or three drawings share a laptop row. */
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 15.5rem), 1fr));
  gap: var(--space-6) var(--space-5);
}
.reveal__cell {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  align-items: center;
  justify-self: center;
  width: 100%;
  max-width: 26rem;
  /* Staggered entrance: 360 ms each, at most 240 ms of delay, so the wall is in place by 600 ms. */
  animation: reveal-in var(--motion-slow) var(--ease-out) backwards;
  animation-delay: min(calc(var(--reveal-index) * 60ms), 240ms);
}
.reveal__cell > :global(.thumb) {
  width: 100%;
}
/* Captions differ in length: keep each row's reaction buttons on one line. */
.reveal__cell > :global(.hd-rpad) {
  margin-top: auto;
}
@keyframes reveal-in {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .reveal__cell {
    animation: none;
  }
}
.reveal__badges {
  position: absolute;
  right: var(--space-2);
  bottom: var(--space-2);
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.reveal__badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
  font-family: var(--font-body);
  font-size: var(--text-label-sm);
  font-weight: 700;
  color: var(--color-ink);
  background: var(--color-card);
  border: 1.5px solid var(--color-ink);
  border-radius: var(--r-pill);
  box-shadow: var(--shadow-pill);
}
/* A reaction floats up from the bottom of the drawing. Absolute and clipped by the stage, so it
   never shifts layout; it lets taps through to the drawing behind it. */
.reveal__burst {
  position: absolute;
  bottom: var(--space-2);
  left: var(--burst-x);
  font-size: 2rem;
  line-height: 1;
  pointer-events: none;
  opacity: 0;
  animation: reaction-burst 900ms var(--ease-out) forwards;
}
@keyframes reaction-burst {
  0% {
    opacity: 0;
    transform: translate(-50%, 0) scale(0.6);
  }
  15% {
    opacity: 1;
    transform: translate(-50%, -1rem) scale(1.1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -7rem) scale(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .reveal__burst {
    display: none;
  }
}
.reveal__empty {
  margin: 0;
  font-family: var(--font-body);
  color: var(--color-ink-muted);
}
</style>
