<script lang="ts">
import { t } from "@/i18n";

let { code, onclick }: { code: string; onclick?: () => void } = $props();
</script>

<!-- With onclick the chip is the copy button (lobby); otherwise a plain label. -->
{#if onclick}
  <button type="button" class="room-code-chip room-code-chip--button" title={t('common.copyRoomCode')} {onclick}>
    <span class="room-code-chip__label">{t('home.roomCodeLabel')}</span>
    <span class="room-code-chip__value">{code}</span>
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  </button>
{:else}
  <span class="room-code-chip">
    <span class="room-code-chip__label">{t('home.roomCodeLabel')}</span>
    <span class="room-code-chip__value">{code}</span>
  </span>
{/if}

<style>
/* Text stays the fixed dark ink in both themes: the chip is always yellow. No
   opacity on the label, which drops it under 4.5:1 in dark mode. */
.room-code-chip {
  width: fit-content;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  background: var(--color-highlighter-yellow);
  color: var(--color-ink-fixed);
  border: 2px dashed var(--color-ink);
  border-radius: 12px 18px 14px 22px;
  padding: 4px 14px;
}
.room-code-chip--button {
  padding-block: 6px;
  cursor: pointer;
  transition: transform var(--motion-fast) var(--ease-spring);
}
.room-code-chip--button:hover {
  transform: translateY(-1px);
}
.room-code-chip__label {
  font-family: var(--font-body);
  font-size: var(--text-label-md);
}
.room-code-chip__value {
  font-family: var(--font-mono);
  font-size: 1.2rem;
  font-weight: 700;
  letter-spacing: 0.3em;
}
</style>
