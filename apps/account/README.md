# account

Cloudflare Worker that owns accounts: registration, lookup by identity, display name, soft delete, the login / usability checks that session-authority calls, and the display-name lookup (`getAccountSummaries`) that the reactions Worker calls. It has no public URL. Other Workers reach it through Service Bindings (Workers RPC, entrypoint `Accounts`). The RPC types are in [`packages/contracts`](../../packages/contracts/src/account.ts) (`@blog/contracts/account`).

Design: [`docs/design-doc/20261214_account_service_split/index.md`](../../docs/design-doc/20261214_account_service_split/index.md).

## Layout

```text
src/index.ts                  Accounts entrypoint: caller allow-list, argument checks, error logging
src/accounts/account.ts       row -> Account mapping, isUsable(state)
src/accounts/account.service.ts   the account use cases; failures are returned as values
src/accounts/account.repo.ts  SQL only
migrations/                   D1 migrations for accounts-dev / accounts-prod-db
test/                         integration tests (RPC entrypoint against the local D1)
```

## Checks

```bash
pnpm --dir apps/account run typecheck
pnpm --dir apps/account test
```

## Deploy

Deploys run from GitHub Actions ([`deploy-account.yml`](../../.github/workflows/deploy-account.yml)): a push to `develop` deploys the dev Worker `account-dev`, a push to `main` deploys the production Worker `account` (`pnpm --dir apps/account run deploy`, which uses `--env prod --keep-vars`). The top-level Wrangler config is dev, so a deploy without `--env` can never overwrite production. Both Workers have `workers_dev` and `preview_urls` turned off.

Required GitHub secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.

A deploy replaces a Worker with the same name. Before the first deploy, check that no Worker named `account` or `account-dev` already exists in the Cloudflare account.

## Database

The Worker binds `ACCOUNTS_DB`: `accounts-dev` (dev) and `accounts-prod-db` (`--env prod`). The migrations in `migrations/` are the only schema source. Do not rename or edit an applied migration file: D1 records applied migrations by file name. There are no `create` scripts, because both databases already exist.

```bash
pnpm --dir apps/account db:migrations:apply:local     # local D1, stored in apps/account/.wrangler/state
pnpm --dir apps/account db:migrations:list:local
pnpm --dir apps/account db:migrations:list:remote     # reads the dev database
pnpm --dir apps/account db:migrations:list:remote:prod
```

Commands with `--remote` (`:remote`, `:remote:prod`) touch the real databases. `apply:remote*` changes the schema: run it only for a reviewed migration.
