<script lang="ts">
import { t } from "@/i18n";
import type { DrawingReveal } from "@/shared/types";
import { useGameStore } from "@/stores/game.svelte";

let { reveal }: { reveal?: Partial<Pick<DrawingReveal, "category" | "guesserId" | "guesses">> } = $props();

const store = useGameStore();

let guesserName = $derived(reveal?.guesserId ? (store.players.get(reveal.guesserId)?.name ?? "") : "");
let guesses = $derived(reveal?.guesses ?? []);
</script>

{#if reveal?.category}
  <div class="caption">
    <p class="caption__category">{reveal.category}</p>
    {#if guesses.length}
      <!-- A guesser who left the room has no name here; their guesses still show. -->
      {#if guesserName}
        <p class="caption__by">{t("roundResults.guessedBy", { name: guesserName })}</p>
      {/if}
      <ul class="caption__guesses">
        {#each guesses as guess, index (index)}
          <li class={["caption__guess", guess.matched && "caption__guess--matched"]}>
            <span aria-hidden="true">{guess.matched ? "✓" : "✗"}</span>
            {guess.text}
            <span class="sr-only">({guess.matched ? t("roundResults.guessMatched") : t("roundResults.guessMissed")})</span>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
.caption {
  width: 100%;
  min-width: 0;
  font-family: var(--font-body);
  font-size: var(--text-label-sm);
  color: var(--color-ink);
  text-align: center;
  overflow-wrap: anywhere;
}
.caption p {
  margin: 0;
}
.caption__category {
  font-weight: 700;
}
.caption__by {
  color: var(--color-ink-muted);
}
.caption__guesses {
  margin: 0;
  padding: 0;
  list-style: none;
}
.caption__guess--matched {
  font-weight: 700;
}
</style>
