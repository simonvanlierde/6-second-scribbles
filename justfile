set shell := ["bash", "-euo", "pipefail", "-O", "nullglob", "-c"]
set dotenv-load := true

# Every compose invocation names its files explicitly. This repo's .env sets
# COMPOSE_FILE so that Dockge's flagless `docker compose up -d` gets prod config;
# that also makes a bare `docker compose` here mean prod, which is not what a
# recipe called `dev-*` or `down-clean` should ever touch.
# One dev project per checkout, so two worktrees never share containers or volumes.
dev_project := env("COMPOSE_PROJECT_NAME", "6ss-dev-" + replace_regex(lowercase(file_name(justfile_directory())), "[^a-z0-9_-]", "-"))
dev_compose := "docker compose -p " + dev_project + " -f compose.yml -f compose.dev.yml"
# -p beats a COMPOSE_PROJECT_NAME exported for dev work, which would otherwise rename prod.
prod_compose := "docker compose -p 6ss-prod -f compose.yml -f compose.prod.yml"
# Prod build and limits under a throwaway project name, so a load test never
# touches a real stack; container names start with tmp- to mark them disposable.
loadtest_compose := "docker compose -p tmp-6ss-load --profile db-seed -f compose.yml -f compose.prod.yml -f backend/loadtest/compose.yml"

# List available recipes.
default:
    @just --list

# Pinned: the profiler runs from a throwaway container that installs it at run time.
py_spy_version := "0.4.3"

# ── Dev ───────────────────────────────────────────────────────────────────────

# Start local frontend/backend dev servers against Dockerized infra.
[group('dev')]
dev: dev-infra-up
    #!/usr/bin/env bash
    set -euo pipefail
    # A background job in a script ignores Ctrl-C, so stop Vite when this script ends. Not
    # `kill 0`: without job control the group holds the caller, which would die too.
    trap 'trap - EXIT INT TERM; kill $(jobs -p) 2>/dev/null || true' EXIT INT TERM
    just frontend/dev &
    just backend/dev

# Start the infrastructure for local development, migrated and seeded.
[group('dev')]
dev-infra-up:
    {{ dev_compose }} up -d database cache
    {{ dev_compose }} run --rm --build database-migrations
    just backend/seed --append

# Stop the infrastructure used by local development.
[group('dev')]
dev-down:
    {{ dev_compose }} stop database cache

# ── Docker ────────────────────────────────────────────────────────────────────

# Start full dev stack in Docker (infra + backend + frontend hot reload).
[group('docker')]
up:
    {{ dev_compose }} up -d

# Stop full dev stack.
[group('docker')]
down:
    {{ dev_compose }} down

# Stop full dev stack and remove volumes.
[confirm("This will delete all local database data. Continue? (y/n)")]
[group('docker')]
down-clean:
    {{ dev_compose }} down -v

# Start full prod stack in Docker (infra + backend + built frontend).
# --pull fetches new base images, so their security fixes reach the build.
[group('docker')]
up-prod:
    {{ prod_compose }} build --pull
    {{ prod_compose }} pull --ignore-buildable
    {{ prod_compose }} up -d

# Stop full prod stack.
[group('docker')]
down-prod:
    {{ prod_compose }} down

# ── Test ──────────────────────────────────────────────────────────────────────

# Run all tests.
[group('test')]
test: test-frontend test-backend

# Run frontend unit tests.
[group('test')]
test-frontend:
    just frontend/test

# Run frontend e2e tests.
[group('test')]
test-e2e:
    just frontend/test-e2e

# Run frontend e2e tests in the Playwright UI.
[group('test')]
test-e2e-ui:
    just frontend/test-e2e-ui

# Run backend tests.
[group('test')]
test-backend:
    just backend/test

# Harness flags pass through, e.g. `just loadtest --smoke`; see docs/capacity.md.
# Measure WebSocket capacity under the prod CPU/memory limits.
[group('test')]
loadtest *args:
    #!/usr/bin/env bash
    set -euo pipefail
    trap '{{ loadtest_compose }} down -v --rmi local' EXIT
    {{ loadtest_compose }} up -d --build --wait backend
    {{ loadtest_compose }} run --rm --build --name tmp-6ss-load-seed database-seed
    just backend/loadtest --url "ws://127.0.0.1:${LOADTEST_PORT:-18000}" --container tmp-6ss-load-backend-1 {{ args }}

# E.g. `just loadtest-ab main HEAD`, or `--rooms 40,50,60` for a ramp; see docs/capacity.md.
# Compare two commits' capacity with pinned CPUs and alternating runs.
[group('test')]
loadtest-ab ref-a ref-b *args:
    cd backend && uv run python -m loadtest.ab {{ ref-a }} {{ ref-b }} {{ args }}

# Samples the backend with py-spy from a throwaway container in its PID namespace while a
# load test runs, then prints self and inclusive time per function. Raw stacks go to
# .tmp/profile/stacks.txt (speedscope reads them). Extra args reach the
# load generator, e.g. `just profile --rooms 80`. py-spy samples a fixed 40 s, so keep
# to one --rooms step and the default --duration, or the later load goes unsampled.
# Profile the backend under WebSocket load.
[group('test')]
profile *args:
    #!/usr/bin/env bash
    set -euo pipefail
    out="$PWD/.tmp/profile"
    rm -rf "$out"
    mkdir -p "$out"
    trap '{{ loadtest_compose }} down -v --rmi local' EXIT
    {{ loadtest_compose }} up -d --build --wait backend
    {{ loadtest_compose }} run --rm --build --name tmp-6ss-load-seed database-seed
    # Root with SYS_PTRACE is what py-spy needs to read the backend's non-root process.
    # PID 1 of the joined namespace is uvicorn. The sampling window outlasts the
    # generator's 30 s measured window plus its ramp-up.
    docker run --rm --name tmp-6ss-profile --pid=container:tmp-6ss-load-backend-1 \
        --cap-add SYS_PTRACE -v "$out":/out python:3.14-slim-trixie \
        sh -c 'pip install -q --no-cache-dir --root-user-action=ignore py-spy=={{ py_spy_version }} \
            && touch /out/ready && py-spy record --pid 1 --nonblocking --rate 100 --duration 40 --format raw \
                --output /out/stacks.txt && rm /out/ready \
            && chown {{ `id -u` }}:{{ `id -g` }} /out/stacks.txt' &
    profiler=$!
    until [ -e "$out/ready" ] || ! kill -0 "$profiler" 2>/dev/null; do sleep 1; done  # load starts once py-spy is installed
    [ -e "$out/ready" ] || { wait "$profiler"; exit 1; }  # pip failed: don't run the load for nothing
    just backend/loadtest --url "ws://127.0.0.1:${LOADTEST_PORT:-18000}" --container tmp-6ss-load-backend-1 \
        --rooms 40 --duration 30 --keep-going {{ args }}
    wait "$profiler"
    (cd backend && uv run python -m loadtest.profile_summary "$out/stacks.txt")

# ── Check & Format ────────────────────────────────────────────────────────────

# Check everything.
[group('check')]
check: check-contracts check-frontend check-backend check-root check-security

# Check the frontend.
[group('check')]
check-frontend:
    just frontend/check

# Check the backend.
[group('check')]
check-backend:
    just backend/check

# Check root-level docs and config files.
[group('check')]
check-root:
    pnpm run check

# Scan the full git history for secrets (Dockerized Betterleaks). The checkout and
# git's shared directory are both mounted at their real paths: in a linked worktree,
# .git is a file pointing at the main checkout's .git, so mounting the checkout alone
# leaves git with no repository. Known dev and test passwords are listed in
# .betterleaksignore.
[group('check')]
check-security:
    docker run --rm --user "$(id -u):$(id -g)" \
        -v "$(pwd)":"$(pwd)" -w "$(pwd)" \
        -v "$(git rev-parse --path-format=absolute --git-common-dir)":"$(git rev-parse --path-format=absolute --git-common-dir)" \
        "$(awk '$NF == "betterleaks" {print $2}' ci/images.Dockerfile)" \
        git --config .betterleaks.toml --redact --no-banner

# Run every git hook over the whole repo, not just staged files (CI runs them too).
[group('check')]
hooks:
    prek run -a

# Format everything.
[group('format')]
format: format-root format-frontend format-backend

# Format root-level docs and config files.
[group('format')]
format-root:
    pnpm run format

# Format the frontend.
[group('format')]
format-frontend:
    just frontend/format

# Format the backend.
[group('format')]
format-backend:
    just backend/format

# ── Build ─────────────────────────────────────────────────────────────────────

# Build the frontend.
[group('build')]
build:
    just frontend/build

# ── Contracts ─────────────────────────────────────────────────────────────────

# Generate all contract artifacts.
[group('contracts')]
generate-contracts:
    just backend/generate-contracts
    pnpm exec biome format --write --config-path . contracts/openapi.json contracts/jsonschema
    just frontend/generate-contracts

# Validate that all tracked contract artifacts are reproducible.
[group('check')]
check-contracts:
    pnpm run contracts:check
    pnpm --dir frontend run type-check

# ── Database ──────────────────────────────────────────────────────────────────

# Run all pending database migrations.
[group('db')]
migrate:
    just backend/migrate

# Create a new migration.
[group('db')]
migrate-new name:
    just backend/migrate-new "{{ name }}"

# Seed the database with card deck data; pass --append or --overwrite to a seeded one.
[group('db')]
seed *args:
    just backend/seed {{ args }}

# ── Install ───────────────────────────────────────────────────────────────────

# Install all dependencies.
[group('install')]
install: install-frontend install-backend

# Install frontend dependencies.
[group('install')]
install-frontend:
    just frontend/install

# Install backend dependencies.
[group('install')]
install-backend:
    just backend/install

# Bump all dependencies to their latest versions.
[group('install')]
bump: bump-root bump-frontend bump-backend

# Bump root-level dependencies.
[group('install')]
bump-root:
    pnpm update --latest

# Bump frontend dependencies.
[group('install')]
bump-frontend:
    just frontend/bump

# Bump backend dependencies.
[group('install')]
bump-backend:
    just backend/bump
