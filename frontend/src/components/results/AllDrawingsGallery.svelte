<script lang="ts">
import DrawingThumbnail from "@/components/results/DrawingThumbnail.svelte";
import RevealCaption from "@/components/results/RevealCaption.svelte";
import HdIconButton from "@/components/ui/HdIconButton.svelte";
import { useDrawingExport } from "@/composables/useDrawingExport";
import { t } from "@/i18n";
import type { GalleryDrawing } from "@/shared/types";

let { drawings }: { drawings: GalleryDrawing[] } = $props();

const { exportDrawing } = useDrawingExport();
const captionIdPrefix = $props.id();

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "drawing"
  );
}

function save(d: GalleryDrawing): void {
  exportDrawing(d.drawing, `scribble-${slug(d.name)}-r${d.round}.png`);
}
</script>

<section class="gallery">
  <h2 class="gallery__title">{t("finalResults.allDrawings")}</h2>
  {#if drawings.length}
    <div class="gallery__grid">
      {#each drawings as d (`${d.playerId}-${d.round}`)}
        <div class="gallery__cell">
          <DrawingThumbnail
            drawing={d.drawing}
            name={d.name}
            color={d.color}
            alt={t("roundResults.drawingAlt", { name: d.name })}
            describedby={d.category ? `${captionIdPrefix}-${d.playerId}-${d.round}` : undefined}
          />
          <RevealCaption reveal={d} id={`${captionIdPrefix}-${d.playerId}-${d.round}`} />
          <div class="gallery__meta">
            <span class="gallery__tag">{t("finalResults.roundTag", { round: d.round })}</span>
            <HdIconButton
              class="gallery__save"
              label={t("finalResults.saveDrawing", { name: d.name })}
              onclick={() => {
                save(d);
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="7 10 12 15 17 10"></polyline>
                <line x1="12" y1="15" x2="12" y2="3"></line>
              </svg>
            </HdIconButton>
          </div>
        </div>
      {/each}
    </div>
  {:else}
    <p class="gallery__empty">{t("roundResults.noDrawings")}</p>
  {/if}
</section>

<style>
.gallery__title {
  margin: 0 0 var(--space-3);
  font-size: var(--text-heading-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--color-ink);
}
.gallery__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: var(--space-5);
}
.gallery__cell {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  align-items: center;
}
.gallery__tag {
  font-family: var(--font-body);
  font-size: var(--text-label-sm);
  color: var(--color-ink-muted);
}
.gallery__meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;
}
.gallery__empty {
  margin: 0;
  font-family: var(--font-body);
  color: var(--color-ink-muted);
}
@media (max-width: 768px) {
  .gallery__grid {
    /* Two drawings per row on a 390 px phone, one on a 320 px phone: never under 150 px. */
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: var(--space-4) var(--space-3);
  }
}
</style>
