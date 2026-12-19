# Product roadmap

Approved on 2026-11-10. The [product brief](../PRODUCT.md) defines the audience,
mission, vision and priorities. The [changelog](../../CHANGELOG.md) records what
each release changes. The three steps below run in this order.

## 1. Comfortable play across devices

Status: built and on main; the check on real phones is still open.

Joining and a whole game should be comfortable on phones and laptops, both
together and over a voice call. These parts are done:

- A game can be played in portrait, without rotating the phone.
- On a phone the drawing canvas keeps a usable height and starts in view, also on
  short screens. The prompts and the toolbar stay reachable
  ([#153](https://github.com/simonvanlierde/6-second-scribbles/pull/153),
  [#203](https://github.com/simonvanlierde/6-second-scribbles/pull/203)).
- Guessing fits short screens: Submit and the field you type in stay on screen
  ([#150](https://github.com/simonvanlierde/6-second-scribbles/pull/150)).
- Joining is tuned for phones: the room code types capitals without autocorrect
  ([#152](https://github.com/simonvanlierde/6-second-scribbles/pull/152)).

The end-to-end tests in `frontend/e2e/mobile-*.spec.ts` check these layouts in
Chromium with phone screen sizes and touch input. A short window stands in for the
space a software keyboard leaves. That is not the same as a real keyboard or as
Safari's viewport.

Still open:

- Play a complete round on a real iPhone in Safari and on a real Android phone in
  Chrome. Enter and edit guesses with the keyboard open, dismiss the keyboard, and
  reconnect without losing the draft.
- Play a two-player game across a phone and a laptop through to the results.
- Add `visualViewport` handling in `GuessingPhase.svelte` only if that check shows
  CSS cannot keep the focused field visible.

## 2. Frantic drawing and a shared reveal wall

Status: the reveal wall is built; the sketchbook look is direction, not done.

Round results open on a wall of the round's drawings, each next to what was on the
card and what its guesser typed
([#215](https://github.com/simonvanlierde/6-second-scribbles/pull/215)). Players
tap a drawing to enlarge it, reactions float up from the drawing on every screen
([#218](https://github.com/simonvanlierde/6-second-scribbles/pull/218)), and the
host can hold the reveal to look longer
([#219](https://github.com/simonvanlierde/6-second-scribbles/pull/219)).

Still open: the chaotic sketchbook direction in [DESIGN.md](../DESIGN.md). Rough
marks, oversized handwriting and playful, unruly motion should make the drawing
phase feel frantic. Controls stay predictable, text stays legible, and reduced
motion is respected.

## 3. Game-night keepsakes

Status: not started.

Players can save a single drawing from the final results today. Extend that into
one sheet of the shared wall, with the drawings and the funny guesses, that players
can share or download to their device. Start with device export; persistent web
links and a server gallery are outside this milestone.
