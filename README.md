# Before the Ink Dries

[![CI](https://github.com/simonvanlierde/6-second-scribbles/actions/workflows/ci.yml/badge.svg)](https://github.com/simonvanlierde/6-second-scribbles/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/simonvanlierde/6-second-scribbles/branch/main/graph/badge.svg)](https://codecov.io/gh/simonvanlierde/6-second-scribbles)
[![CodSpeed](https://img.shields.io/endpoint?url=https://codspeed.io/badge.json)](https://app.codspeed.io/simonvanlierde/6-second-scribbles?utm_source=badge)
[![6ss.duinlab.nl](https://img.shields.io/website?url=https%3A%2F%2F6ss.duinlab.nl&up_message=online&down_message=offline)](https://6ss.duinlab.nl)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

*Is that a horse?* Before the Ink Dries is a real-time multiplayer drawing and guessing game. Everyone races through their own list of prompts, then each player guesses another player's drawings.

Play it live at [6ss.duinlab.nl](https://6ss.duinlab.nl) on a laptop or a phone held upright. The phone layouts are tested in a desktop browser at phone sizes. A check on real phones, Safari on iPhone included, is [still to come](frontend/docs/roadmap.md#1-comfortable-play-across-devices).

It's a Svelte 5 frontend and a FastAPI backend, kept in sync by committed, generated contracts.

| The drawer's view | What the guessers see |
| --- | --- |
| ![Drawer working through a themed prompt list](docs/screenshots/desktop-drawing.png) | ![Guesser racing to name each doodle](docs/screenshots/desktop-guessing.png) |

## Docs

- [Product brief](frontend/PRODUCT.md) and the [roadmap](frontend/docs/roadmap.md)
- [Architecture](docs/architecture.md), including how production runs, and the [design decisions](docs/adr/)
- [Capacity](docs/capacity.md): how many rooms one backend holds
- [Frontend](frontend/README.md), [backend](backend/README.md), and [contracts](contracts/README.md)
- [Accessibility statement](frontend/docs/accessibility.md) and [privacy](docs/privacy.md): what the game keeps about you
- [Contributing](CONTRIBUTING.md) and [development](DEVELOPMENT.md): setup, checks, adding a language or a category, deploy

## Attribution

Before the Ink Dries is inspired by *Six Second Scribbles* by Hazel Reynolds, published by [Gamely Games](https://gamelygames.com/products/six-second-scribbles), and the solo web version by [Oliver Culley de Lange](https://github.com/OliverCulleyDeLange/6ss). It is not affiliated with or endorsed by Gamely Games. The repository, the address 6ss.duinlab.nl and the `6ss` abbreviation in the code keep the old working title; the [name decision](docs/adr/0003-product-name.md) says why.

## License

The code is under the [MIT License](LICENSE). The original *Six Second Scribbles* game concept, brand, and card content belong to their owners.
