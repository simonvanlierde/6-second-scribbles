---
status: accepted
date: 2026-12-11
---

# Product name: Before the Ink Dries

## Context and Problem Statement

The game used the name of the board game that inspired it, *Six Second Scribbles* by Hazel
Reynolds (Gamely Games). The concept, brand and card content belong to Gamely Games, so the web
game needs a name of its own that still credits the original.

## Decision Outcome

- The game is called **Before the Ink Dries**, with the tagline "Is that a horse?". The tagline
  replaces "Doodle. Guess. Laugh.": it is a joke about a bad drawing, which is what friends laugh
  at in this game.
- The name stays English in every locale. The tagline is translated so the joke lands in each
  language.
- The home page, the About dialog and the README say the game is inspired by *Six Second
  Scribbles* by Hazel Reynolds (Gamely Games). Only these attribution lines use the old name.
- The repository name, the address 6ss.duinlab.nl, package and Compose project names and the
  `6ss` abbreviation in the code stay. Renaming them would break links and deploys for no gain
  to players.

### Consequences

- A web search on 2026-12-12 found no game or app with this name. No trademark register search
  was done.
- The social card (`docs/og-card.html`, `frontend/public/og.png`) shows the new name and tagline.
