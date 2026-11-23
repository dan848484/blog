# session-authority

Cloudflare Workers + Durable Objects service for session issuance and validation.

## Deploy

Production deploys run from GitHub Actions after pushes to `main` that touch `apps/session-authority` or shared workspace install files.

The workflow lives at [.github/workflows/deploy-session-authority.yml](/Users/danfuji/Documents/Projects/blog/.github/workflows/deploy-session-authority.yml) and runs:

```bash
pnpm --dir apps/session-authority test
pnpm --dir apps/session-authority deploy
```

`pnpm --dir apps/session-authority deploy` maps to `wrangler deploy --env prod --keep-vars`. The default (top-level) environment is dev: it deploys the separate `session-authority-dev` Worker bound to `accounts-dev`, so a deploy without `--env` can never overwrite the production Worker. The `prod` environment keeps the existing `session-authority` Worker name and binds `ACCOUNTS_DB` to `accounts-prod-db`. The command preserves Cloudflare-managed plain vars and applies Durable Object migrations declared in [`wrangler.jsonc`](/Users/danfuji/Documents/Projects/blog/apps/session-authority/wrangler.jsonc).

## GitHub Secrets

GitHub Actions needs these repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

The API token should be able to deploy Workers for the target Cloudflare account.

## Cloudflare Runtime Configuration

Keep runtime configuration in Cloudflare, not in GitHub Actions.

Because deploys use `--keep-vars`, Cloudflare Dashboard or prior `wrangler`-managed vars are preserved during GitHub Actions deploys.

Configure these plain-text vars on the production Worker:

- `SESSION_AUTH_CONFIG_NEXT_WEB_CLIENT_ID`
- `SESSION_AUTH_CONFIG_NEXT_WEB_ALLOWED_ROUTES`
- `SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID`
- `SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES` — should be `/session/debug` only. Account listing/hard-delete no longer live behind an HTTP endpoint; they run from `blog-ops-tool` directly against D1.

Configure these secrets on the production Worker:

- `SESSION_AUTH_CONFIG_NEXT_WEB_SECRET`
- `SESSION_AUTH_CONFIG_OPS_TOOL_SECRET`

Example commands:

```bash
pnpm --dir apps/session-authority exec wrangler secret put SESSION_AUTH_CONFIG_NEXT_WEB_SECRET --env prod
pnpm --dir apps/session-authority exec wrangler secret put SESSION_AUTH_CONFIG_OPS_TOOL_SECRET --env prod
```
