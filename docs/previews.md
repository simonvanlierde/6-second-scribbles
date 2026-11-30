# Pull request previews

Each pull request from this repository gets a live copy of the frontend on a
`https://six-second-scribbles-pr-<number>.<subdomain>.workers.dev` address. A comment on the
pull request links to it, and each push edits that comment.

The preview is static: `frontend/dist` on a Cloudflare Worker. There is no backend, so rooms
and games do not start. Use it to check layout, locale and styling, including on a phone. The
screenshot artifacts in `docs/screenshots` are unchanged.

## Lifecycle

- `.github/workflows/preview.yml` builds on every ready pull request, then deploys it with
  `wrangler.preview.jsonc` as Worker `six-second-scribbles-pr-<number>`. A third job posts the
  address with `.github/scripts/preview-comment.sh`. That job alone holds `pull-requests: write`
  and runs no code from the pull request. The script posts only a workers.dev address.
- Fork pull requests, bot pull requests (Dependabot) and drafts get no preview. A repo
  without the secrets below skips the deploy with a notice and stays green.
- `.github/workflows/preview-retire.yml` deletes the Worker when the pull request closes or
  turns draft, and sweeps daily for any it missed. Run it by hand with PR numbers to retire
  those, or empty to run the sweep.
- Previews are public and send `X-Robots-Tag: noindex`.

## Secrets

The deploy and the retire job read `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the
`preview` environment. The preview job runs the pull request's code with that token, so
anyone who can push a branch here can deploy a Worker under the account.
