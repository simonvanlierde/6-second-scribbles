<!-- Four marker strokes around the edge of the nearest positioned ancestor, over its content, with a
     rim of paper outside them. The ancestor has light paper in both themes, no border or shadow of its
     own, and does not clip: the rim and the stroke ends run 4px past its box. -->
<svg class="hd-rough-frame" aria-hidden="true">
  <!-- Each side is stretched along its length only, so the wobble stays the same few pixels at any size. -->
  <svg width="100%" height="8" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0,7.4 C24,6 62,8.2 100,6.4" />
  </svg>
  <svg x="100%" width="8" height="100%" viewBox="0 0 8 100" preserveAspectRatio="none" aria-hidden="true">
    <path d="M-6.4,0 C-8.2,30 -6,68 -7.2,100" />
  </svg>
  <svg y="100%" width="100%" height="8" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
    <path d="M100,-7.6 C70,-6 34,-8.2 0,-6.4" />
  </svg>
  <svg width="8" height="100%" viewBox="0 0 8 100" preserveAspectRatio="none" aria-hidden="true">
    <path d="M7.8,100 C6,66 8.2,32 6.4,0" />
  </svg>
</svg>

<style>
.hd-rough-frame {
  position: absolute;
  inset: -4px;
  width: calc(100% + 8px);
  height: calc(100% + 8px);
  overflow: visible;
  /* The rim keeps the dark ink readable against a dark page. */
  box-shadow: inset 0 0 0 4px var(--color-drawing-paper);
  border-radius: 3px;
  pointer-events: none;
  fill: none;
  stroke: var(--color-ink-fixed);
  stroke-width: 3.5px;
  stroke-linecap: round;
}
.hd-rough-frame svg {
  overflow: visible;
}
.hd-rough-frame path {
  vector-effect: non-scaling-stroke;
}
</style>
