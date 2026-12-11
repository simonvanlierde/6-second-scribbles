<script lang="ts">
import { t } from "@/i18n";
import type { DrawingReveal } from "@/shared/types";
import { useGameStore } from "@/stores/game.svelte";

let {
  reveal,
  id,
}: {
  reveal?: Partial<Pick<DrawingReveal, "category" | "items" | "guesserId" | "guesses">>;
  // Lets the drawing point at this caption as its accessible description.
  id?: string;
} = $props();

const store = useGameStore();

let guesserName = $derived(reveal?.guesserId ? (store.players.get(reveal.guesserId)?.name ?? "") : "");
let items = $derived(reveal?.items ?? []);
let guesses = $derived(reveal?.guesses ?? []);
</script>

{#if reveal?.category}
  <div class="caption" {id}>
    <div class="caption__side">
      <p class="caption__label">{t("roundResults.itWas")}</p>
      <p class="caption__category">{reveal.category}</p>
      {#if items.length}
        <ul class="caption__list caption__list--inline">
          {#each items as item, index (index)}
            <!-- One line: whitespace before </li> would put a space before the comma. -->
            <li class={["caption__entry", item.matched && "caption__entry--matched"]}>{#if item.matched}<span aria-hidden="true">✓</span>{" "}{/if}{item.text}{#if item.matched}<span class="sr-only">{` (${t("roundResults.guessMatched")})`}</span>{/if}</li>
          {/each}
        </ul>
      {/if}
    </div>
    <div class="caption__side">
      <!-- A guesser who left the room has no name here; their guesses still show. -->
      {#if guesserName}
        <p class="caption__label">{t("roundResults.guessedBy", { name: guesserName })}</p>
      {/if}
      {#if guesses.length}
        <ul class="caption__list">
          {#each guesses as guess, index (index)}
            <li class={["caption__entry", guess.matched && "caption__entry--matched"]}>
              <span aria-hidden="true">{guess.matched ? "✓" : "✗"}</span>
              {guess.text}
              <span class="sr-only">({guess.matched ? t("roundResults.guessMatched") : t("roundResults.guessMissed")})</span>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="caption__none">{t("roundResults.noGuessesSubmitted")}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
.caption {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  font-family: var(--font-body);
  font-size: var(--text-body-md);
  line-height: 1.3;
  color: var(--color-ink);
  overflow-wrap: anywhere;
}
/* Prompt and guesses sit side by side when the tile is wide enough, stacked when not. */
.caption__side {
  flex: 1 1 7.5rem;
  min-width: 0;
}
.caption p {
  margin: 0;
}
.caption__label,
.caption__none {
  font-size: var(--text-label-md);
  color: var(--color-ink-muted);
}
.caption__category {
  font-family: var(--font-display);
  font-weight: 700;
}
.caption__list {
  margin: 0;
  padding: 0;
  list-style: none;
}
/* A card holds up to ten items: let them run on as one comma-separated line, not ten rows. */
.caption__list--inline li {
  display: inline;
}
.caption__list--inline li:not(:last-child)::after {
  content: ", ";
  font-weight: 400;
}
.caption__entry--matched {
  font-weight: 700;
}
</style>
