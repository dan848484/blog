# session-authority

Cloudflare Workers + Durable Objects service for session issuance and validation.

## Accounts

Accounts live in the separate `account` Worker (`apps/account`). Two calls go through the `ACCOUNTS` Service Binding (`props.caller: "session-authority"`; types in `@blog/contracts/account`):

- `Sessions.create` / `POST /session/create` calls `ACCOUNTS.recordLogin(userId)` first. An unknown account gives `404 account_not_found`; a deleted or suspended one gives `403 account_unavailable`. No session is created in either case.
- `Sessions.validate` / `POST /session/validate` calls `ACCOUNTS.checkUsable(userId)` after the Durable Object accepts the session. A deleted, suspended or hard-deleted account gives `401` (`account_unavailable` / `account_not_found`). If the account Worker cannot be reached, validation fails (it fails closed).

Local development needs both Workers, see the root [README](../../README.md#run-locally). The tests replace the account Worker with a stateless fake (`test/fake-account-worker.js`); the real behavior is tested in `apps/account`.

## Deploy

Production deploys run from GitHub Actions after pushes to `main` that touch `apps/session-authority` or shared workspace install files.

The workflow lives at [.github/workflows/deploy-session-authority.yml](../../.github/workflows/deploy-session-authority.yml) and runs:

```bash
pnpm --dir apps/session-authority test
pnpm --dir apps/session-authority deploy
```

`pnpm --dir apps/session-authority deploy` maps to `wrangler deploy --env prod --keep-vars`. The default (top-level) environment is dev: it deploys the separate `session-authority-dev` Worker, so a deploy without `--env` can never overwrite the production Worker. The `prod` environment keeps the existing `session-authority` Worker name. This Worker has no database: it reaches accounts through the `ACCOUNTS` Service Binding to the `account-dev` Worker (dev) or the `account` Worker (prod), which must exist before this Worker is deployed. The command preserves Cloudflare-managed plain vars and applies Durable Object migrations declared in [`wrangler.jsonc`](wrangler.jsonc).

## GitHub Secrets

GitHub Actions needs these repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

The API token should be able to deploy Workers for the target Cloudflare account.

## Cloudflare Runtime Configuration

Keep runtime configuration in Cloudflare, not in GitHub Actions.

Because deploys use `--keep-vars`, Cloudflare Dashboard or prior `wrangler`-managed vars are preserved during GitHub Actions deploys.

Configure these plain-text vars on the production Worker:

- `SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID`
- `SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES` — production value (checked 2026-12-13): `/session/create,/session/validate,/session/logout,/session/debug,/ops/accounts,/ops/accounts/*`. `/ops/accounts` is not a route in this Worker's code (account listing/hard-delete run from `blog-ops-tool` directly against D1), so it currently allows nothing. This Worker has no `/accounts*` routes either (accounts moved to the `account` Worker, which has no HTTP API). The two `/ops/accounts` entries can be dropped from the var; update `OPS_TOOL_PRODUCTION_ALLOWED_ROUTES` in `test/intergration-test/test-auth-config.ts` and this line in the same change.

Configure these secrets on the production Worker:

- `SESSION_AUTH_CONFIG_OPS_TOOL_SECRET`

Example commands:

```bash
pnpm --dir apps/session-authority exec wrangler secret put SESSION_AUTH_CONFIG_OPS_TOOL_SECRET --env prod
```
