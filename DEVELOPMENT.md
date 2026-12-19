# Developing Before the Ink Dries

How to set up the project, run its checks, change its content and deploy it. [The README](README.md) is for
the people who play it.

## Set up

You need Node 26+, Python 3.14+, `pnpm`, `uv`, `just`, and Docker.

```bash
just install                                   # install dependencies
cp backend/.env.example backend/.env.dev
uv tool install prek && prek install           # git hooks, once per clone
just dev                                        # Docker services, seed data, dev servers
```

Then open <http://localhost:3001>. `just dev` starts Postgres and Redis in Docker, runs the migrations, adds
any card decks the database lacks, and runs the backend and the Vite server on the host. `just dev-down` stops
the containers. `just up` runs the whole stack in containers instead; run `just seed` once after it, or a round
has no cards to deal.

The git hooks format and lint what you commit, check the commit message, and spell-check what you push. CI runs
them too. In a clone that still has the old lefthook hooks, `prek install -f` replaces them.

The frontend finds the backend on its own. `frontend/.env.example` explains `VITE_BACKEND_HOST`, which you set
only when the backend runs on another host.

## Check

Run the checks and the unit tests, which need no Docker. CI runs this block in a fresh container.

```sh
just install
just check-frontend check-backend
just test-frontend
uv run --directory backend pytest tests/unit
```

The full set, which needs Docker and, for the Playwright tests, a browser:

```text
just check          # contracts, lint, types, and the secret scan (needs Docker)
just test           # frontend unit tests and every backend test (the integration tests start containers)
just format         # format everything
just hooks          # every git hook over the whole repo
just test-e2e       # Playwright against the real backend; starts its own database, cache and backend
just frontend/test-a11y   # axe scans of the pages that need no backend
```

`just test-e2e` starts its own servers and stops them when it ends; a dev server already on the port makes it
fail, unless you set `PW_REUSE=1` to test against that server. `just` lists every recipe.

If you change what the backend sends or accepts, run `just generate-contracts` so the frontend stays in sync
([ADR 0001](docs/adr/0001-committed-generated-contracts.md)).

## Parallel checkouts

Each checkout gets its own Compose project, `6ss-dev-<folder name>`, so a second clone or git worktree has its
own containers and database. Set `COMPOSE_PROJECT_NAME` to pick another name. To run two stacks at once, give
the second one other ports by exporting these in its shell:

| Variable | Default | Used by |
| --- | --- | --- |
| `POSTGRES_PORT` | 5432 | the database container, the backend, migrations and the seeder |
| `REDIS_PORT` | 6379 | the cache container and the backend |
| `BACKEND_PORT` | 8000 | the backend, and the Vite proxy to it |
| `FRONTEND_PORT` | 3001 | the Vite server and the Playwright tests |

```sh
export POSTGRES_PORT=15432 REDIS_PORT=16379 BACKEND_PORT=18000 FRONTEND_PORT=13001
just dev            # or just test-e2e
```

Export them rather than putting them in `backend/.env.dev`: Compose and Vite do not read that file, and the
backend lets the environment win over it.

## Adding a language

1. Add the language code to `SUPPORTED_LOCALES` and its own name to `LOCALE_LABELS` in
   `frontend/src/shared/locales.ts`. If a browser reports the language with a code the app does not use, map it
   in `getBrowserLocale` there, as Chinese does.
2. Copy `frontend/src/locales/en.json` to `frontend/src/locales/<code>.json` and translate every value. Keep
   each `{placeholder}` and every ICU plural branch the language needs.
3. In `backend/scripts/seed_data.yaml`, add a translation for the code to every prompt (a `label` and its
   `aliases`) and to every category (a `name`). A category is offered in a language only when the category and
   all its prompts have that translation.
4. In `backend/app/scoring.py`, add the code to `_S_PLURAL_LANGUAGES` if the language makes plurals with `-s`.
   For a CJK language, also add it to `CJK_LOCALES` in `backend/tests/unit/test_seed_data_quality.py`.
5. Run `just test-frontend` (every locale file has exactly the keys in `en.json`) and
   `uv run --directory backend pytest tests/unit/test_seed_data_quality.py`.
6. Run `just seed --overwrite`, start `just dev`, pick the language in Settings, and play a round: the cards
   and the category name show in the new language.

The live site picks up the new decks only after the reseed in [Deploy](#deploy).

## Adding a category

1. In `backend/scripts/seed_data.yaml`, find each word the category needs under `prompts:`. Add the ones that
   are not there yet: an `id`, and a `label` and `aliases` for all 12 locales.
2. Add an entry under `system_categories:` with an `id` (the slug), a `difficulty` (`easy`, `medium` or
   `hard`), `default_locale: en`, a `name` for all 12 locales, and `items`: ten prompt ids, like every other
   category.
3. Run `uv run --directory backend pytest tests/unit/test_seed_data_quality.py`. It catches untranslated
   aliases, an alias that matches another card in the same category, and a prompt in no category.
4. Run `just seed --append`, start `just dev`, and play rounds until the new category comes up.

The live site picks up a new category after the reseed in [Deploy](#deploy).

## Maintainer tasks

### Social card

`frontend/public/og.png` is the 1200x630 card shown when the link is shared. Its source is
[`docs/og-card.html`](docs/og-card.html). The cat on the paper and the timer are captured from the running app,
so a change to either needs a new render (needs Playwright Chromium):

```sh
cd frontend && pnpm og-card
```

### Deploy

The live site runs on the app server as the Compose stack in [`compose.prod.yml`](compose.prod.yml), reached
only through a Cloudflare Tunnel ([architecture](docs/architecture.md#runtime-topology)). The checkout there has
two files that git does not track:

- `.env`, from [`.env.example`](.env.example): the tunnel token, plus `COMPOSE_FILE` and `COMPOSE_PROFILES`, so
  a plain `docker compose up -d` runs the prod config with `cloudflared`.
- `backend/.env.prod`, from `backend/.env.example`: the database password and `ALLOWED_ORIGINS` set to the
  site's origin. The backend refuses to start in prod without `ALLOWED_ORIGINS`, or with the example's
  database password `password`.

Before you update, read the `[Unreleased]` section of [CHANGELOG.md](CHANGELOG.md) for upgrade notes. To update,
run this in the checkout on the app server:

```sh
git fetch origin main
git merge --ff-only origin/main
just up-prod
```

`just up-prod` rebuilds the images on fresh base images, pulls the others, and recreates what changed. The
migrations run before the backend starts. They give up after waiting 3 s for a table lock; if one does, run
`just up-prod` again. If `up -d` fails with "removal of container ... is already in progress", the backend may
be left stopped: run `docker compose -f compose.yml -f compose.prod.yml up -d` at once.

Reseed when `backend/scripts/seed_data.yaml` changed. The prod seeder uses the YAML baked into the image, so
run it after `just up-prod`:

```sh
docker compose -f compose.yml -f compose.prod.yml --profile db-seed \
  run --rm --build database-seed python -m scripts.seed_data --overwrite
```

`--overwrite` updates categories and prompts in place, so rooms that are open keep working. On an empty
database, leave out the arguments after `database-seed`.

Check that the site is healthy:

```sh
docker compose -f compose.yml -f compose.prod.yml ps
curl -fsS https://6ss.duinlab.nl/healthz
curl -sS --fail-with-body https://6ss.duinlab.nl/api/health   # a 503 body says whether the database or Redis is down
```

The backend logs one line when a game starts (`game_started`: players, spectators, rounds, room language)
and one when it ends (`game_finished`: also `outcome`, `rounds_played` and `duration_s`). They hold no
names, ids, addresses or room codes. To count the games in the logs Docker still keeps (3 x 10 MB per
container):

```sh
docker compose -f compose.yml -f compose.prod.yml logs backend | grep -c '"event": "game_finished"'
```

To roll back, check out the previous release tag and run `just up-prod`. First read the upgrade notes of each
release you go back over: some migrations cannot be undone, and some releases drop the open rooms on a
rollback.
