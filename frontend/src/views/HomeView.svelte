<script lang="ts">
import AboutDialog from "@/components/home/AboutDialog.svelte";
import HomeCreateJoin from "@/components/home/HomeCreateJoin.svelte";
import HowToPlayDialog from "@/components/home/HowToPlayDialog.svelte";
import HdLogo from "@/components/ui/HdLogo.svelte";
import { t } from "@/i18n";

let howOpen = $state(false);
let aboutOpen = $state(false);
</script>

  <div class="home-page">
    <header class="home-hero">
      <HdLogo class="home-logo" />
      <h1 class="home-wordmark">{t("home.title")}</h1>
      <svg class="home-underline" viewBox="0 0 300 18" fill="none" aria-hidden="true" preserveAspectRatio="none">
        <path
          d="M4 12 C 46 4, 96 16, 150 10 S 250 4, 296 12"
          stroke="var(--color-marker-red)"
          stroke-width="5"
          stroke-linecap="round"
        />
      </svg>
      <p class="home-tagline">{t("home.tagline")}</p>
      <p class="home-pitch">{t("home.pitch")}</p>
    </header>

    <main class="home-main"><HomeCreateJoin /></main>

    <footer class="home-footer">
      <button type="button" class="home-footer__link" onclick={() => { howOpen = true; }}>{t("home.howToPlay")}</button>
      <span class="home-footer__sep" aria-hidden="true">·</span>
      <button type="button" class="home-footer__link" onclick={() => { aboutOpen = true; }}>{t("settings.about")}</button>
    </footer>
    <p class="home-credit">{t("home.inspiredBy")}</p>

    <HowToPlayDialog bind:open={howOpen} />
    <AboutDialog bind:open={aboutOpen} />
  </div>

<style>
:global(.home-page) {
  min-height: 100svh;
  max-width: 560px;
  margin: 0 auto;
  padding: 32px 20px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 24px;
  position: relative;
  z-index: 1;
}
:global(.home-hero) {
  text-align: center;
}
:global(.home-logo) {
  --logo-size: 64px;
  margin-bottom: 20px;
}
:global(.home-wordmark) {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: clamp(2.5rem, 8vw, 3.5rem);
  line-height: 1;
  margin: 0;
  color: var(--color-ink);
}
/* The marker underline draws itself in on load — the one signature moment,
   embodying "doodle" before the player has done anything. */
:global(.home-underline) {
  display: block;
  width: min(300px, 70%);
  height: 16px;
  margin: 6px auto 10px;
}
:global(.home-underline) path {
  stroke-dasharray: 340;
  stroke-dashoffset: 340;
  animation: home-draw 900ms var(--ease-out) 200ms forwards;
}
@keyframes home-draw {
  to {
    stroke-dashoffset: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  :global(.home-underline) path {
    animation: none;
    stroke-dashoffset: 0;
  }
}
:global(.home-tagline) {
  font-family: var(--font-body);
  font-size: var(--text-body-lg);
  color: var(--color-ink-muted);
  margin: 0;
}
:global(.home-pitch) {
  max-width: 34rem;
  margin: 12px auto 0;
  font-family: var(--font-body);
  font-size: var(--text-body-md);
  line-height: 1.45;
  color: var(--color-ink);
  text-wrap: pretty;
}
/* Japanese has no spaces: break between phrases, not inside a word. */
:global(.home-pitch:lang(ja)) {
  word-break: auto-phrase;
}
/* Short phones: a smaller hero keeps the room code field and Join above the fold. */
@media (max-height: 600px) {
  :global(.home-page) {
    padding-top: 20px;
  }
  :global(.home-logo) {
    --logo-size: 48px;
    margin-bottom: 12px;
  }
}
:global(.home-footer) {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}
:global(.home-footer__link) {
  background: transparent;
  border: 0;
  color: var(--color-ballpoint-blue);
  font-family: var(--font-body);
  font-size: var(--text-body-md);
  text-decoration: underline wavy;
  text-underline-offset: 4px;
  cursor: pointer;
  min-height: 44px;
  padding: 8px 12px;
}
:global(.home-credit) {
  margin: -16px 0 0;
  text-align: center;
  font-family: var(--font-body);
  font-size: var(--text-label-md);
  color: var(--color-ink-muted);
}
:global(.home-footer__sep) {
  color: var(--color-ink-muted);
  font-size: var(--text-body-md);
  user-select: none;
}
</style>
