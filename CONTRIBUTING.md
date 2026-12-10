# Contributing

This is a personal project, but issues and pull requests are welcome. To set up,
follow [DEVELOPMENT.md](DEVELOPMENT.md).

## Before you open a PR

Install the git hooks once per clone with [prek](https://prek.j178.dev), as
[DEVELOPMENT.md](DEVELOPMENT.md#set-up) shows.

Run these first. `just check` and `just test` cover most of what CI runs. The
accessibility and e2e jobs are below.

```bash
just check      # contracts, lint, types, and security checks
just test       # frontend + backend test suites
just format     # auto-format everything
just hooks      # every git hook over the whole repo
```

Every change that alters behaviour comes with tests: a fix with a test that fails
without it, a feature with tests for the new paths. Backend tests use pytest, frontend
unit tests use Vitest, and user flows go in the Playwright e2e suite.

## Coding standards

Python follows [Ruff](https://docs.astral.sh/ruff/) for lint and format and `ty` for
types. TypeScript and Svelte follow [Biome](https://biomejs.dev) and `tsc`. Markdown,
YAML and prose are linted by the git hooks. `just format` fixes most findings, and
`just check` reports the rest.

If you change what the backend sends or accepts, run `just generate-contracts` so
the frontend stays in sync ([ADR 0001](docs/adr/0001-committed-generated-contracts.md)).

## Accessibility checks

- **Static linting:** Biome's a11y rules, run by `pnpm --dir frontend run lint`.
- **axe scans:** Playwright with [`@axe-core/playwright`](https://github.com/dequelabs/axe-core-npm)
  scans pages against the WCAG 2.1 A/AA rule tags, in the light and the dark theme.
  `a11y.spec.ts` covers Home, the Settings panel, and the `/__ds` page, which need
  only the frontend: CI runs it as the `a11y` job, and locally `just frontend/test-a11y`.
  `a11y-game.spec.ts` covers the lobby, drawing, guessing and round results, which
  need the backend: it runs in the `e2e` job and in `just test-e2e`.
- **Accessibility-tree assertions:** the e2e suite finds elements by ARIA role and
  accessible name, so those flows pass only when the roles and labels are there.
  CI runs them as the `e2e` job. Locally: `just test-e2e`. It starts the database,
  the cache, and the backend itself, so Docker must be running.

These tools check specific WCAG A/AA rules. A passing axe run is not a manual audit,
and it does **not** certify WCAG AA conformance.

## Commit messages

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), checked
by a `commitlint` git hook. For example: `fix(scoring): reject short-substring fuzzy matches`.
