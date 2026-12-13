# AGENTS.md

## Workspace Overview

- This repository is a pnpm workspace rooted at the repository root.
- The main projects currently live under `apps/`:
  - `apps/blog`
  - `apps/session-authority`
  - `apps/account`
- `pnpm-workspace.yaml` includes both `apps/*` and `packages/*`.
- `packages/contracts` holds the type-only RPC contracts shared between the apps (`@blog/contracts/account`). It has no runtime code.

### Repository Shape

Use this command when you need a quick view of the top-level structure:

```bash
tree -L 2 -a -I 'node_modules|.next|.wrangler|.git'
```

```text
.
├── .env.local
├── .gitignore
├── AGENTS.md
├── README.md
├── apps
│   ├── account
│   ├── blog
│   └── session-authority
├── docs
│   └── design-doc
├── package.json
├── packages
│   └── contracts
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
```

## Project Roles

- `apps/blog`: Next.js blog application.
- `apps/session-authority`: session and authentication-related Cloudflare Worker service (Durable Objects). It asks the account Worker whether an account may log in or keep its sessions.
- `apps/account`: account Cloudflare Worker service. It owns the account D1 databases and their migrations, and has no public URL (Workers RPC through Service Bindings only).
- `packages/contracts`: type-only RPC contracts shared by the apps.

## Dependency Rules

- Add dependencies to the specific app that uses them.
- Do not add runtime or app-specific dependencies to the workspace root.
- Only add root-level dependencies if the change is intentionally introducing shared workspace tooling.

## Environment Files

- Each app owns its own environment files under its app directory.
- Use app-local files such as `.env`, `.env.local`, and related variants inside `apps/blog`, `apps/session-authority` or `apps/account` as needed.
- Do not rely on root-level environment files for app runtime configuration.

## Generated and Runtime Files

- Do not manually edit generated or runtime directories such as `.next` and `.wrangler`.
- Ignore `node_modules` when inspecting or editing source code unless the task explicitly requires package internals.

## D1 Database Configuration Synchronization

- Each D1 database sits in the folder of the service that owns it. Only `apps/account/wrangler.jsonc` binds the account D1 databases (`ACCOUNTS_DB`), and only `apps/reactions/wrangler.jsonc` binds the reactions D1 databases (`REACTIONS_DB`: `reactions-dev` for dev, `reactions-prod` for `prod`). No other app binds D1 or reads those tables; other apps use the `Accounts` RPC (`@blog/contracts/account`) or the `Reactions` RPC.
- The same rules apply to `apps/reactions`: when its databases are created, renamed or replaced, update `apps/reactions/wrangler.jsonc` for the dev and `prod` environments, and keep the migrations only in `apps/reactions/migrations/`.
- When a D1 database is created, renamed, replaced, or receives a new database ID, update `apps/account/wrangler.jsonc` for every affected environment: development/default (`accounts-dev`) and `prod` (`accounts-prod-db`). Do not leave a placeholder database ID after the database has been created.
- `blog-ops-tool` (a separate repository) keeps its own copy of the `database_id` values for `wrangler d1 execute`. Update it when a database ID changes.
- Before completing a database-binding change, run a Wrangler deployment dry-run for each affected environment. Use `pnpm --dir apps/account exec wrangler deploy --dry-run` for the default (dev) environment, which targets the `account-dev` Worker and the `accounts-dev` database, and add `--env prod` for the production environment. The production Worker is `account` and is only reachable through `--env prod`; never run a non-dry-run `wrangler deploy` without an explicit `--env`. The same rule applies to `apps/session-authority` (`session-authority-dev` / `session-authority`) when its Service Bindings change.
- Schema migrations live only in `apps/account/migrations/`; do not duplicate migration files under another app merely to keep the binding configuration synchronized. Do not rename or edit an applied migration file: D1 records applied migrations by file name.
- The migration commands are the `db:migrations:*` scripts in `apps/account/package.json`. Commands with `--remote` read or change the real databases, so run them only on purpose.

## Validation Rules

- For changes in `apps/session-authority`, run unit tests with:

```bash
pnpm --dir apps/session-authority test
```

- For changes in `apps/account`, run type checks and tests with:

```bash
pnpm --dir apps/account run typecheck
pnpm --dir apps/account test
```

- For cross-project auth or session changes, validate each affected app individually rather than assuming a single workspace-wide test command.

## Working Boundaries

- Prefer changes that stay within a single project unless the task explicitly affects shared auth or API behavior.
- When a change touches both apps, keep the contract between them explicit and verify both sides independently.

## Coding Guideline

Make sure you follow these guidelines when coding.

### Multiple arguments are preffered instead of passing an object.

```
//NG
func({a:"a", b:"b"});

//OK
func("a","b");
```
