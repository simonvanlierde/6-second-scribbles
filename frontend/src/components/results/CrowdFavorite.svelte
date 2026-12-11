<script lang="ts">
import DrawingThumbnail from "@/components/results/DrawingThumbnail.svelte";
import { t } from "@/i18n";
import type { CrowdFavorite, GalleryDrawing } from "@/shared/types";

let { favorites, drawings }: { favorites: CrowdFavorite[]; drawings: GalleryDrawing[] } = $props();

// The award names a drawing by its drawer and round; the picture comes from the gallery.
let winners = $derived(
  favorites.flatMap((favorite) => {
    const drawing = drawings.find((d) => d.playerId === favorite.playerId && d.round === favorite.round);
    return drawing ? [{ ...drawing, reactions: favorite.reactions }] : [];
  }),
);
</script>

{#if winners.length}
  <section class="crowd-favorite" aria-labelledby="crowd-favorite-title">
    <h2 id="crowd-favorite-title" class="crowd-favorite__title">
      {winners.length > 1 ? t("finalResults.crowdFavorites") : t("finalResults.crowdFavorite")}
    </h2>
    <ul class="crowd-favorite__list">
      {#each winners as d (`${d.playerId}-${d.round}`)}
        <li class="crowd-favorite__item">
          <DrawingThumbnail
            drawing={d.drawing}
            name={d.name}
            color={d.color}
            alt={t("roundResults.drawingAlt", { name: d.name })}
          />
          <p class="crowd-favorite__count">
            {`${t("finalResults.reactionCount", { count: d.reactions })} · ${t("finalResults.roundTag", { round: d.round })}`}
          </p>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
.crowd-favorite {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-4);
}
.crowd-favorite__title {
  margin: 0;
  font-family: var(--font-display);
  font-weight: 700;
  font-size: var(--text-heading-lg);
  color: var(--color-ink);
}
.crowd-favorite__list {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-6);
  margin: 0;
  padding: 0;
  list-style: none;
}
.crowd-favorite__item {
  width: min(16rem, 100%);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* Phones: keep the standings close below; ties sit side by side. */
@media (max-width: 768px) {
  .crowd-favorite__list {
    gap: var(--space-4);
  }
  .crowd-favorite__item {
    width: auto;
    flex: 0 1 10rem;
    min-width: 0;
  }
}
.crowd-favorite__count {
  margin: 0;
  text-align: center;
  font-family: var(--font-body);
  font-size: var(--text-body-md);
  color: var(--color-ink-muted);
}
</style>
