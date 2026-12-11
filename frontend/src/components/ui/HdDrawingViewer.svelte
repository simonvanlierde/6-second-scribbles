<script lang="ts">
import HdDialog from "@/components/ui/HdDialog.svelte";
import { t } from "@/i18n";

/** Shows one drawing as large as the screen allows. Closing returns focus to the opener (native <dialog>). */
let {
  src,
  title,
  open = $bindable(false),
}: {
  src: string;
  /** Names the drawing; also its alt text. */
  title: string;
  open?: boolean;
} = $props();
</script>

<HdDialog bind:open {title} closeLabel={t("common.close")} actions={false} class="hd-viewer">
  <img class="hd-viewer__img" {src} alt={title}>
</HdDialog>

<style>
/* Overrides HdDialog's 420 px confirm-box size: full width on phones, at most 80vh tall elsewhere. */
:global(dialog.hd-dialog.hd-viewer) {
  width: min(100%, calc(80vh * 4 / 3 + 32px));
  max-width: none;
  max-height: 100dvh;
  overflow: auto;
  border: 0;
  padding: max(var(--space-2), env(safe-area-inset-top)) max(var(--space-4), env(safe-area-inset-right))
    max(var(--space-4), env(safe-area-inset-bottom)) max(var(--space-4), env(safe-area-inset-left));
  animation: hd-viewer-in var(--motion-base) var(--ease-out);
}
.hd-viewer__img {
  display: block;
  box-sizing: border-box;
  width: 100%;
  max-height: 80vh;
  object-fit: contain;
  /* Paper in both themes, so a white-pen stroke shows in dark mode. */
  background: var(--color-drawing-paper);
  border: 2.5px solid var(--color-ink);
  border-radius: var(--r-card);
}
@keyframes -global-hd-viewer-in {
  from {
    opacity: 0;
    scale: 0.92;
  }
}
@media (prefers-reduced-motion: reduce) {
  :global(dialog.hd-dialog.hd-viewer) {
    animation: none;
  }
}
</style>
