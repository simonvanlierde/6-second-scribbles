# Backend

The backend is a FastAPI app. It serves the HTTP API under `/api` and the WebSocket
game protocol under `/ws/{room_id}`. PostgreSQL stores the category content;
Redis holds saved rooms, rate limits, and caches. There are no accounts: a player is
the player id and rejoin key their browser keeps.

## Main Modules

- `app/categories/`: category lookup and locale handling
- `app/scoring.py`: guess matching and scoring
- `app/rooms/`: room lifecycle, gameplay state, and WebSocket orchestration
- `app/system/`: health and service metadata endpoints
- `app/core/`: configuration, logging, database, Redis, and shared infrastructure
- `alembic/`: database migrations
- `scripts/`: the card deck seeder and its data, and the contract exporter
- `loadtest/`: the WebSocket load generator behind `just loadtest` ([capacity](../docs/capacity.md))
- `tests/`: `unit/` needs no services, `integration/` starts Postgres and Redis, `benchmarks/` holds the CodSpeed benchmarks

## Local Setup

From the `backend/` directory:

```bash
just install
cp .env.example .env.dev
just dev          # http://localhost:8000
```

Other commands:

```bash
just test         # pytest suite
just check        # formatting, linting, and static type checks
just format
just migrate
just migrate-new "describe-change"
just seed
just generate-contracts
```

## Data Model Notes

Each category and prompt is stored once as base content, with its translations for
every locale in a JSONB `translations` column, so one copy of the game logic checks
guesses and shows prompts in every language. The tables are `categories`, `prompts`
and `category_prompts`.
