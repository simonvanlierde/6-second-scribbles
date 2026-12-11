# Frontend

The frontend is a Svelte 5 single-page app. Players use it to create rooms, join games,
draw, guess, and see the round results in real time.

## Main Areas

- `src/views/`: route-level screens
- `src/components/`: reusable UI building blocks
- `src/composables/`: canvas, timer, sound, and room lifecycle logic; `connection/` holds
  the WebSocket client and its message handlers
- `src/stores/`: reactive auth, game, and drawing state
- `src/router/`: the routes below
- `src/lib/`: the HTTP API client, drawing image encoding, and Zod setup
- `src/config/`: backend host, game settings bounds and timings, pens and brush sizes
- `src/locales/`: one translation catalog per language
- `src/shared/`: shared types and small domain helpers, including the supported locales
- `src/styles/`: design tokens, fonts, and the paper texture; `src/assets/main.css` holds the global CSS
- `src/generated/`: API and protocol types generated from [`contracts/`](../contracts/README.md);
  regenerate with `pnpm run contracts:generate`

Reactive stores and helpers use Svelte runes in `.svelte.ts` modules. Keep their returned
objects intact when reading reactive properties.

Translations use Lingui with explicit IDs in `src/locales/*.json`. Catalogs use ICU
message syntax and compile during the Vite build; other languages load on demand.

## Routes

- `/`: home and room entry flow
- `/rooms/:roomCode`: live room experience
- `/__ds`: the design-system page, which the axe scans and overlay tests use; only the dev
  server routes it, and a built bundle sends it home like any unknown path

The room route shows a different screen for the lobby, drawing, guessing, round
results, final results, and spectators. The server's current state decides which one.

## Local Setup

From the `frontend/` directory:

```bash
pnpm install
cp .env.example .env.local   # optional: point the app at a custom backend
pnpm run dev
```

In the repo's Docker-backed dev setup, the app runs on `http://localhost:3001` by default.

Other commands (a local `justfile` wraps these):

```bash
pnpm run build
pnpm run lint
pnpm run type-check
pnpm run test:unit     # Vitest: components, stores, composables, utilities
pnpm run test:e2e      # Playwright: browser-level flows
pnpm run contracts:generate
```
