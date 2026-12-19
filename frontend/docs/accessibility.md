# Accessibility statement

This page covers Before the Ink Dries at [6ss.duinlab.nl](https://6ss.duinlab.nl).
Simon van Lierde builds Before the Ink Dries and is responsible for this page.

## Using Before the Ink Dries

You can:

- switch to a dark theme, which follows your device's setting;
- find the controls by their role and name, which the end-to-end tests rely on.

You can play on a laptop or on a phone held upright. On a phone the drawing canvas and the
Finish button stay on screen, and while guessing, the field you type in and Submit stay in view.

The drawing canvas needs a mouse, finger or stylus.

## How accessible Before the Ink Dries is

Before the Ink Dries aims to meet [WCAG 2.2](https://www.w3.org/TR/WCAG22/) at level AA.

Its conformance is **not assessed**: nobody has checked it against every WCAG 2.2 rule yet.
Simon van Lierde runs the checks below. No outside expert has tested it.

## Known problems

- Drawing is possible only with a pointing device, and there is no keyboard alternative. No fix planned.
  [2.1.1 Keyboard]
- The phone layouts are tested only in Chromium with a phone-sized screen. Nobody has played a full
  game on a real iPhone, in Safari, or with a real software keyboard open, so the keyboard may still
  cover the field you type in. The
  [roadmap](roadmap.md#1-comfortable-play-across-devices) lists this check. [1.4.10 Reflow]

## Tell us about a problem

If any part of Before the Ink Dries is hard or impossible for you to use, email
[code@duinlab.nl](mailto:code@duinlab.nl). Tell us what you tried to do, what happened, and
which browser and assistive technology you use, if any. If you have a GitHub account, you can also
[open an issue](https://github.com/simonvanlierde/6-second-scribbles/issues/new).

We'll reply within 10 working days.

## How we check

These automatic checks run on every proposed change:

- [axe-core](https://github.com/dequelabs/axe-core) scans for WCAG 2.1 level A and AA problems:
  - the home page, settings panel and design-system page, in both themes;
  - the room screens: room not found, the invite page with no name, lobby, drawing, guessing,
    round results and final results for players, and drawing, guessing, round results and final
    results for a spectator. These run twice: on a 1280x720 desktop in the light theme, and on a
    390x844 touch phone in the dark theme.
- [Biome's accessibility rules](https://biomejs.dev/linter/javascript/rules/#a11y) check the code for
  mistakes such as missing alt text or invalid ARIA.

Automatic tools find only some problems, so passing them doesn't mean there are none.
Nobody has tested Before the Ink Dries by hand with only a keyboard or with a screen reader.
It needs HTML, CSS and JavaScript to work.

## About this statement

Prepared: 9 November 2026

Last reviewed: 19 December 2026

Next review: within 12 months of the last review.

Method: self-assessment, using the checks under How we check.
