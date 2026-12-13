# Account Service Split

## Status

Accepted (2026-12-14). The owner asked us not to wait for a design review ("it is just a split; there should not be many technical decisions"). Open points were decided with the recommended option and are listed under [Decisions and rejected options](#decisions-and-rejected-options). Implementation follows the [slice table](#slice-table), one reviewable PR per slice, into the integration branch `feature/account-split`.

Code facts below were read from `origin/develop` at `19805b4` (2026-12-14). Cloudflare facts marked with a source were checked against the official documentation on 2026-12-14. Anything not confirmed is listed under [Not verified](#not-verified). The production Cloudflare account and the GitHub settings were not read while writing this document.

## Background and goal

`apps/session-authority` owns two things today: sessions (Durable Objects) and accounts (D1 `accounts-dev` / `accounts-prod-db`). The owner wants accounts in their own Worker, and wants each service to own its database inside its own folder instead of the shared root `db/` folder.

The reactions feature (issue #9) comes after this split. It will call the new account Worker's `Accounts` RPC (for example, for display names), so the split should leave a clean, typed account API behind.

Goal: move accounts out of session-authority with no data migration and no user-visible change, except one deliberate fix for deleted accounts ([D3](#d3-deleted-accounts-the-account-worker-owns-the-state-session-authority-asks-it)). Speed matters more than polish: the split is mostly a move.

Out of scope: new account features, an ORM, the test-tool upgrade (`@cloudflare/vitest-pool-workers` 0.8 → `@cloudflare/vitest-plugin`), and the reactions service. Each comes later as its own PR.

## Current architecture (develop)

```mermaid
flowchart LR
  subgraph blog["blog / blog-dev (Next.js on Workers)"]
    CB["/api/auth/callback"]
    AR["/api/account, /api/account/display-name"]
    LIB["app/lib/session-authority.ts"]
  end
  subgraph sa["session-authority / session-authority-dev"]
    RPC_S["Sessions entrypoint"]
    RPC_A["Accounts entrypoint"]
    HTTP["fetch: /session/*, /accounts* (HMAC)"]
    SH["handlers/session.handler.ts"]
    AH["handlers/account.handler.ts"]
    AS["domain/accounts.service.ts"]
    DO[("SessionsDO / ReplayGuardDO")]
  end
  D1[("D1 accounts-dev / accounts-prod-db<br/>config: db/wrangler.jsonc<br/>migrations: db/migrations/users")]
  OPS["blog-ops-tool (other repo)"]

  CB --> LIB
  AR --> LIB
  LIB -- "binding SESSIONS" --> RPC_S
  LIB -- "binding ACCOUNTS" --> RPC_A
  RPC_S --> SH
  RPC_A --> AH
  HTTP --> SH
  HTTP --> AH
  AH --> AS
  SH -- "ensureAccountExists,<br/>updateAccountLastLoginAt" --> AS
  SH --> DO
  AS --> D1
  OPS -- "HMAC: /session/*" --> HTTP
  OPS -- "wrangler d1 execute --remote<br/>(account list / hard delete)" --> D1
```

What each piece does today:

- **`src/rpc.ts`**: two `WorkerEntrypoint` classes, `Sessions` and `Accounts`. Each method checks `ctx.props.caller` against a per-method allow-list (only `blog` today), then calls the HTTP-shaped handler and unwraps `{ data }` into `RpcResult<T> = { ok: true; data } | { ok: false; error: { errorType, status, message } }`.
- **`Accounts` methods**: `getByIdentity(provider, providerUserId)`, `register(provider, providerUserId)`, `updateDisplayName(accountId, displayName)`, `delete(accountId)`.
- **`src/domain/accounts.service.ts`**: raw SQL on `env.ACCOUNTS_DB`. `registerAccount` inserts `users` and then `user_identities` through `withSession('first-primary')`, and deletes the `users` row by hand if the second insert fails. Soft delete sets `state = 'deleted'`.
- **`src/handlers/session.handler.ts` → `createSessionHandler`**: `ensureAccountExists(userId)` (checks that the row exists, **not its state**) → creates the session in `SessionsDO` → `updateAccountLastLoginAt(userId)`. If that update fails, it deletes the new session and returns 500 `account_last_login_update_failed`.
- **`validateSessionHandler`**: asks `SessionsDO` only. It does not look at the account.
- **HTTP `/accounts*` routes** (`src/index.ts` → `resolveAccountRoute`): behind HMAC. The only HMAC client is `ops-tool`, and its production allow-list (`SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES`, recorded in `apps/session-authority/README.md` and `test/intergration-test/test-auth-config.ts`, checked 2026-12-13) is `/session/create,/session/validate,/session/logout,/session/debug,/ops/accounts,/ops/accounts/*`. So **no production caller can reach `/accounts*`**. `/ops/accounts*` matches no route in the code.
- **blog** (`apps/blog/app/lib/session-authority.ts`): hand-copied `Account` / `RpcResult` / binding types, `SessionAuthorityError(status, errorType, message)`. The HTTP path was removed in PR #58. Bindings in `apps/blog/wrangler.jsonc`: `SESSIONS` and `ACCOUNTS`, both to `session-authority` (prod, top level) or `session-authority-dev` (`env.dev`), `props: { caller: "blog" }`.
- **blog-ops-tool** (`~/Documents/Projects/blog-ops-tool`): `session` subcommands call session-authority over HMAC. `account list` / `account delete` (hard delete) run `wrangler d1 execute --remote` against the same D1, using its own `wrangler.jsonc` that copies the `database_id` values.
- **DB config**: `db/wrangler.jsonc` (`migrations_dir: "migrations/users"`, files `0001_create_user_tables.sql` and `0002_move_last_login_to_users.sql`). The root `package.json` has the `db:accounts:*` scripts. `apps/session-authority` runs `wrangler dev --persist-to ../../db/.wrangler/state` so it shares the local D1 that the root scripts migrate.
- **Deploys**: `.github/workflows/deploy-session-authority.yml` and `deploy-blog.yml` run **only on pushes to `develop` (dev) and `main` (prod)**. Merging a slice into `feature/account-split` deploys nothing.
- **Tests (session-authority)**: the integration tests create the account schema by hand (`test-utils.ts` → `ensureAccountsSchema`), not from the migration files.

### Deleted accounts today (confirmed by reading, not by running)

Both problems in the code-reading guide (6-8, 6-9) are real in the code:

1. **A deleted account can log in again with the same Yahoo! ID.** The callback calls `getByIdentity`, which returns the deleted account (the identity row still exists), then `Sessions.create(accountId)`. `ensureAccountExists` checks only that the row exists, so a session is issued and `last_login_at` is updated. The user lands on `/membership/settings`.
2. **Other sessions stay valid after deletion.** `DELETE /api/account` revokes only the current session. `Sessions.validate` never looks at the account, so other devices stay logged in until their TTL (7 days by default). The same holds after an ops-tool hard delete.

## Target architecture

```mermaid
flowchart LR
  subgraph blog["blog / blog-dev"]
    LIB["app/lib/session-authority.ts"]
  end
  subgraph sa["session-authority / session-authority-dev"]
    RPC_S["Sessions entrypoint"]
    HTTP["fetch: /session/* (HMAC)"]
    SH["handlers/session.handler.ts"]
    DO[("SessionsDO / ReplayGuardDO")]
  end
  subgraph acc["account / account-dev (new)"]
    RPC_A["Accounts entrypoint<br/>(RPC only, no public URL)"]
    SVC["accounts/account.service.ts"]
    REPO["accounts/account.repo.ts"]
  end
  D1[("D1 accounts-dev / accounts-prod-db<br/>(same databases, unchanged)<br/>apps/account/migrations")]
  C["packages/contracts<br/>(@blog/contracts/account, types only)"]
  OPS["blog-ops-tool"]

  LIB -- "SESSIONS (caller: blog)" --> RPC_S
  LIB -- "ACCOUNTS (caller: blog)" --> RPC_A
  RPC_S --> SH
  HTTP --> SH
  SH --> DO
  SH -- "ACCOUNTS (caller: session-authority)<br/>recordLogin / checkUsable" --> RPC_A
  RPC_A --> SVC --> REPO --> D1
  OPS -- "HMAC: /session/*" --> HTTP
  OPS -- "wrangler d1 execute (unchanged)" --> D1
  C -. "types" .- LIB
  C -. "types" .- SH
  C -. "implements" .- RPC_A
```

Login after the split:

```mermaid
sequenceDiagram
  participant B as blog (callback)
  participant A as account Worker
  participant S as session-authority
  participant D as SessionsDO
  B->>A: getByIdentity(yahoo, sub)
  alt not found
    B->>A: register(yahoo, sub)
  end
  A-->>B: { ok: true, value: account }
  B->>S: Sessions.create(accountId, ttl)
  S->>A: recordLogin(accountId)
  alt account_not_found / account_unavailable
    A-->>S: { ok: false, error: { code } }
    S-->>B: { ok: false, error: 404 / 403 }
  else ok
    A-->>S: { ok: true, value: null }
    S->>D: create session
    S-->>B: { ok: true, data: { sessionId, exp } }
  end
```

Validation after the split: `Sessions.validate` asks `SessionsDO` first, then `ACCOUNTS.checkUsable(userId)`. A deleted, suspended or hard-deleted account makes every one of its sessions fail validation.

## Decisions

### D1. New Worker: name and scope

- **Folder / package**: `apps/account`, package name `account` (the other apps use unscoped names: `blog`, `session-authority`).
- **Worker names**: `account-dev` at the top level (dev) and `account` under `env.prod`. This follows session-authority's layout (top level = dev, so a deploy without `--env` can never hit production) and the AGENTS.md rule "never run a non-dry-run `wrangler deploy` without an explicit `--env`".
- **Entrypoint**: `Accounts` (same name as today, so the blog binding only changes its `service`). The default export answers every HTTP request with 404. `workers_dev: false` and `preview_urls: false`: the Worker is reachable only through Service Bindings.
- **What moves**: the `Accounts` RPC (`src/rpc.ts`) and the account domain (`src/domain/accounts.service.ts`), rewritten into the convention's three files. The behavior and SQL stay the same, including the manual compensation in registration.
- **What does not move**: the HTTP `/accounts*` routes (`src/handlers/account.handler.ts`) and the HMAC code. No production caller can reach `/accounts*` (see the allow-list above), and the blog uses RPC only. They are deleted from session-authority in the last phase. The account Worker has no HTTP API, so it gets no HMAC and no Hono.
- **New methods** (additive): `recordLogin(accountId)` and `checkUsable(accountId)`, called only by session-authority.

### D2. Session creation and the account: session-authority calls the account Worker

`createSessionHandler` replaces `ensureAccountExists` + `updateAccountLastLoginAt` with **one** call made **before** the session is created:

1. `ACCOUNTS.recordLogin(userId)`. The account Worker checks that the account exists and is usable (`onboarding` or `active`), then sets `last_login_at` and `updated_at`.
2. Only if that returns `ok`, create the session in `SessionsDO`.

Failure handling:

| Result of `recordLogin` | session-authority returns | Session created? |
|---|---|---|
| `{ ok: true }` | continues | yes |
| `account_not_found` | 404 `account_not_found` (as today) | no |
| `account_unavailable` (deleted / suspended) | 403 `account_unavailable` (new) | no |
| `invalid_argument` | 400 `user_id_required` | no |
| `caller_not_allowed` (binding misconfigured) | 500, logged with `console.error` | no |
| RPC throws (account Worker or D1 down) | 500, logged | no |
| `ok`, then `SessionsDO` fails | 500 `session_creation_failed` (as today) | no, but `last_login_at` was already updated |

Why this order: the compensation step (delete the session when the `last_login_at` update fails) disappears, and with it the error type `account_last_login_update_failed`. The cost is that `last_login_at` can move forward for a login whose session creation then failed. `last_login_at` is informational only, so we accept that.

### D3. Deleted accounts: the account Worker owns the state, session-authority asks it

- **Who decides "usable"**: only the account Worker. The rule is one pure function in `src/accounts/account.ts`: `isUsable(state)` is true for `onboarding` and `active`.
- **Login after deletion is refused.** `recordLogin` returns `account_unavailable` for `deleted` and `suspended`, so `Sessions.create` fails and the callback answers its generic 401. Re-registering with the same Yahoo! ID stays impossible: the identity row is kept, and `UNIQUE (provider, provider_user_id)` would block a second row. Allowing re-registration later is a product decision; refusing now is easy to change.
- **Other sessions die at their next validation.** `Sessions.validate` calls `ACCOUNTS.checkUsable(userId)` after `SessionsDO` says the session is valid. `account_not_found` or `account_unavailable` → 401 with that error type. This also covers hard deletes done by ops-tool directly in D1, which no "on delete" hook could see.
- **Fail closed**: if `checkUsable` throws (account Worker or D1 down), validation fails and the blog treats the user as logged out (`getCurrentSession` already returns `null` on any error).
- **Cost**: one extra RPC and one D1 read per validation. Validation runs on `/membership` pages and on account API calls only. Latency is measured on dev at checkpoint B ([Not verified](#not-verified)).
- `updateDisplayName` keeps refusing deleted accounts, now also suspended ones, with the same `account_unavailable` code (it was `account_deleted`; no client reads the value).

### D4. DB location: `apps/account/migrations`, same file names, same databases

- `git mv db/migrations/users/0001_create_user_tables.sql apps/account/migrations/` (and `0002_...`). **Names and contents stay byte-for-byte the same.** D1 records each applied migration in `d1_migrations` by its path relative to `migrations_dir`, so a file with the same name in the new folder counts as already applied (source: <https://developers.cloudflare.com/d1/reference/migrations/>, "Each migration's name is recorded in the migrations table as the path relative to `migrations_dir`"). The new folder is the default `migrations/`, so `migrations_dir` is omitted.
- `db/wrangler.jsonc` becomes `apps/account/wrangler.jsonc`, with the same `database_name` / `database_id` for dev and prod. No new database is created and no data moves.
- The root `db:accounts:*` scripts move to `apps/account/package.json` as `db:migrations:*`. The root `wrangler` devDependency goes too: it existed only for those scripts.
- Local D1 state moves from `db/.wrangler/state` to `apps/account/.wrangler/state` (wrangler's default). Developers re-run `pnpm --dir apps/account db:migrations:apply:local` once. Until the last phase, session-authority's `dev` script points `--persist-to` at `../account/.wrangler/state`, because it still binds `ACCOUNTS_DB` for its old `Accounts` entrypoint.
- **Schema freeze**: no new migration until the last phase is in production. During the split, two Workers bind the same D1.
- blog-ops-tool keeps writing to D1 directly. That breaks the "one D1, one owning service" rule, and we accept it as an operator-tool exception: it uses the operator's own Cloudflare login, and `checkUsable` (D3) makes its hard deletes effective for sessions.

### D5. Blog binding switch and deploy order

- The blog keeps the binding name `ACCOUNTS` and changes only the `service`: `session-authority` → `account` (top level, prod) and `session-authority-dev` → `account-dev` (`env.dev`). The entrypoint stays `Accounts` and `props` stays `{ caller: "blog" }`.
- Because deploys happen only on pushes to `develop` and `main`, **the slice order alone cannot enforce the deploy order.** The split is therefore merged from `feature/account-split` into `develop` at three checkpoints (A, B, C), and each checkpoint reaches production before the next is merged into `develop`. See [Deploy order and rollback](#deploy-order-and-rollback).

### D6. ops-tool (other repo) and the `/ops/accounts` allow-list entries

- **No change is needed for the split.** ops-tool's `session` subcommands keep calling `/session/*`. Its `account` subcommands use `database_id` values, which do not change.
- After the split, `ops-tool session create` for a deleted account returns 403 `account_unavailable` instead of creating a session. That is intended.
- `/ops/accounts` and `/ops/accounts/*` in the production allow-list match no route, so they allow nothing. **We do not change the production var during the split**: it is outside the critical path and harmless. Optional follow-up for the owner, after checkpoint C: drop the two entries from `SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES` in the Cloudflare dashboard, then update the mirror in `test-auth-config.ts` and `apps/session-authority/README.md` in the same small PR.
- Follow-up in the blog-ops-tool repo (doc only): its `wrangler.jsonc` comment and README say to mirror `apps/session-authority/wrangler.jsonc`. After checkpoint C, point them to `apps/account/wrangler.jsonc`.

### D7. Shared types: `packages/contracts`, types only

`packages/contracts/src/account.ts`, published as `@blog/contracts/account` through `exports` (no barrel file). The account Worker's `Accounts` class `implements AccountRpc`. session-authority and the blog type their `ACCOUNTS` binding as `AccountRpc` and delete their hand-copied account types. The first slice checks with a small spike that both apps resolve the subpath import and type-check ([Not verified](#not-verified)). If that fails, fall back to `wrangler types` with the account Worker's config (the official way), which can be switched later either way.

## Folder structure

This follows the backend convention ("one service = one folder = one Worker; feature folder with domain / service / repo; dependencies passed as arguments; no DI container, no barrel files").

```text
apps/account/
├── package.json              # name "account"; scripts: dev, deploy (= --env prod), test, typecheck, cf-typegen, db:migrations:*
├── wrangler.jsonc            # main src/index.ts; top level = account-dev, env.prod = account; workers_dev/preview_urls false;
│                             # d1_databases ACCOUNTS_DB (same database_name/database_id as db/wrangler.jsonc today; default migrations_dir)
├── worker-configuration.d.ts # generated by `wrangler types`; never edited by hand; committed
├── tsconfig.json
├── vitest.config.ts          # readD1Migrations("migrations") → TEST_MIGRATIONS binding; self service bindings with props.caller
├── README.md                 # deploy and DB commands (slice 05)
├── migrations/
│   ├── 0001_create_user_tables.sql        # moved from db/migrations/users/, name and content unchanged
│   └── 0002_move_last_login_to_users.sql  # same
├── src/
│   ├── index.ts              # default export: fetch → 404. class Accounts extends WorkerEntrypoint implements AccountRpc:
│   │                         # caller allow-list, argument parsing, then call the service with env.ACCOUNTS_DB
│   └── accounts/
│       ├── account.ts        # AccountRow → Account mapping, isUsable(state). No env, no D1
│       ├── account.service.ts# getByIdentity, register, updateDisplayName, softDelete, recordLogin, checkUsable
│       │                     # (db, ...args) → AccountResult. Expected failures are returned, never thrown
│       └── account.repo.ts   # SQL only (prepare / bind / first / run); moved from accounts.service.ts
└── test/
    ├── apply-migrations.ts   # setupFiles: applyD1Migrations(env.ACCOUNTS_DB, env.TEST_MIGRATIONS)
    ├── env.d.ts              # cloudflare:test ProvidedEnv
    ├── tsconfig.json
    └── accounts.test.ts      # through the RPC entrypoint, against the local D1

packages/contracts/
├── package.json              # name "@blog/contracts", private, exports { "./account": "./src/account.ts" }
└── src/account.ts            # types only (no runtime code)
```

- Dependencies point one way: `index.ts` → `account.service.ts` → `account.repo.ts` / `account.ts`. `account.ts` knows nothing about `env` or D1.
- The repository's coding guideline (AGENTS.md: "multiple arguments are preferred instead of passing an object") applies: `registerAccount(db, provider, providerUserId)`, not `registerAccount(deps, { provider, providerUserId })`. The only dependency is the `D1Database`, so there is no deps object.
- `index.ts` is the single place where unexpected errors are handled. Each method wraps its call, logs with `console.error({ caller, method }, error)` (never the arguments) and **rethrows**. The caller sees a rejected promise, which is the convention for bugs and outages.
- Pin the same tool versions as session-authority (`wrangler ^4.60`, `vitest ^3.2.4`, `@cloudflare/vitest-pool-workers ^0.8.53`, `typescript ^5.5`). Write tests in the 0.8 style (`cloudflare:test`, `defineWorkersConfig`), not in the `@cloudflare/vitest-plugin` style that today's docs show.

## RPC contract

`packages/contracts/src/account.ts` (complete content for slice 02):

```ts
export type AccountState = 'onboarding' | 'active' | 'suspended' | 'deleted';

export type Account = {
	accountId: string;
	state: AccountState;
	displayName: string | null;
	createdAt: string;
	updatedAt: string;
	activatedAt: string | null;
	deletedAt: string | null;
	lastLoginAt: string | null;
};

// Expected failures only. Bugs and outages are thrown and reach the caller as a rejected promise.
export type AccountErrorCode =
	| 'invalid_argument' // empty or non-string argument
	| 'caller_not_allowed' // props.caller is not allowed to call this method
	| 'account_not_found'
	| 'account_unavailable'; // state is deleted or suspended

export type AccountResult<T> = { ok: true; value: T } | { ok: false; error: { code: AccountErrorCode; message: string } };

export interface AccountRpc {
	getByIdentity(provider: string, providerUserId: string): Promise<AccountResult<Account>>;
	register(provider: string, providerUserId: string): Promise<AccountResult<Account>>;
	updateDisplayName(accountId: string, displayName: string): Promise<AccountResult<Account>>;
	delete(accountId: string): Promise<AccountResult<null>>;
	recordLogin(accountId: string): Promise<AccountResult<null>>;
	checkUsable(accountId: string): Promise<AccountResult<null>>;
}
```

| Method | Allowed `props.caller` | Behavior (same as today unless marked) |
|---|---|---|
| `getByIdentity` | `blog` | Account for the identity, in any state (deleted included). `account_not_found` if none |
| `register` | `blog` | Idempotent: returns the existing account for the identity, else creates an `onboarding` account |
| `updateDisplayName` | `blog` | Trims; `onboarding` → `active` with `activated_at`. `account_unavailable` for deleted **and suspended** (changed: was `account_deleted`, deleted only) |
| `delete` | `blog` | Soft delete; idempotent. `account_not_found` if unknown |
| `recordLogin` | `session-authority` | **New.** `account_not_found` / `account_unavailable`, else sets `last_login_at` |
| `checkUsable` | `session-authority` | **New.** `account_not_found` / `account_unavailable`, else `ok`. Read only |

Notes:

- `props.caller` missing → `caller_not_allowed`, the same as today's `'unknown'` caller.
- Arguments are parsed once in `index.ts`: a non-string, or a string that is blank after `trim()`, → `invalid_argument`. `register` trims `provider` / `providerUserId`, as today.
- The blog maps codes to HTTP statuses in one place (`app/lib/session-authority.ts`), so its routes keep using `SessionAuthorityError(status, errorType, message)`: `invalid_argument` → 400, `caller_not_allowed` → 403, `account_not_found` → 404, `account_unavailable` → 409.
- session-authority's own `Sessions` entrypoint keeps its current `RpcResult` shape (`{ ok, data }` / `{ errorType, status, message }`). Changing it is outside this split.
- Rules for later changes: additive only (optional arguments, new methods). A breaking change gets a new entrypoint name. The provider deploys first.

## DB and migration move

Who runs what: every command with `--remote` reads production, so **the owner runs it** (or a worker the owner explicitly authorizes) and pastes the output into the slice 03 PR. Nobody runs `migrations apply --remote` during this split, because there is no schema change.

1. **Baseline, on `develop` before slice 03** (old config):
   ```bash
   pnpm db:accounts:migrations:list:remote
   pnpm db:accounts:migrations:list:remote:prod
   ```
   Expected for both: no migrations to apply. If either lists a file, stop and sort that out first. It has nothing to do with the move.
2. **Move, on the slice 03 branch**: `git mv` the two `.sql` files and `db/wrangler.jsonc`. Edit only the config (`$schema`, `name`, drop `migrations_dir`), then check that the SQL is unchanged:
   ```bash
   git diff --stat -M origin/feature/account-split -- db apps/account/migrations   # both files show as 100% renames
   ```
3. **Check the new config against the remote databases** (same branch):
   ```bash
   pnpm --dir apps/account exec wrangler d1 migrations list accounts-dev --remote
   pnpm --dir apps/account exec wrangler d1 migrations list accounts-prod-db --remote --env prod
   ```
   Expected for both: no migrations to apply. **If any file is listed, do not apply and do not merge.** Compare the recorded names (read only):
   ```bash
   pnpm --dir apps/account exec wrangler d1 execute accounts-dev --remote --command "SELECT name FROM d1_migrations"
   ```
4. **Local**: the local state starts empty in its new place, so applying both files locally is expected:
   ```bash
   pnpm --dir apps/account db:migrations:apply:local
   pnpm --dir apps/account db:migrations:list:local   # → nothing to apply
   ```
   The old `db/.wrangler/state` folder can be deleted by hand. It is gitignored.
5. Merge slice 03 only when its PR description has the outputs of steps 1 and 3.

`apps/account/package.json` scripts (replacing the root `db:accounts:*`):

| Script | Command |
|---|---|
| `db:migrations:list:local` | `wrangler d1 migrations list accounts-dev --local` |
| `db:migrations:apply:local` | `wrangler d1 migrations apply accounts-dev --local` |
| `db:migrations:list:remote` | `wrangler d1 migrations list accounts-dev --remote` |
| `db:migrations:apply:remote` | `wrangler d1 migrations apply accounts-dev --remote` |
| `db:migrations:list:remote:prod` | `wrangler d1 migrations list accounts-prod-db --remote --env prod` |
| `db:migrations:apply:remote:prod` | `wrangler d1 migrations apply accounts-prod-db --remote --env prod` |

The `create` scripts are dropped. Both databases already exist, and creating one again would give it a new `database_id`.

Slice 03 rewrites AGENTS.md's "D1 Database Configuration Synchronization" section: `apps/account/wrangler.jsonc` owns the databases and migrations. Until slice 09, `apps/session-authority/wrangler.jsonc` still binds the same `database_name` / `database_id` and must match. From slice 09 on, only the account Worker binds D1.

## Deploy order and rollback

Merging a slice into `feature/account-split` deploys nothing. `feature/account-split` is merged into `develop` (merge commit) at three checkpoints. **A checkpoint is merged into `develop` only after the previous checkpoint has been released to `main` and checked in production.** That keeps the order "account Worker first, callers next, removal last" in both dev and prod, even though the deploy workflows run in parallel.

| Checkpoint | Slices | On merge to `develop` (dev) | Release to `main` (prod) | Check before moving on |
|---|---|---|---|---|
| **A: account Worker exists** | 02–05 | `deploy-account.yml` creates `account-dev`. The blog and session-authority workflows also run again, because the root `package.json` and the lockfile changed. Their code is unchanged | creates `account` | Before the first deploy, the owner checks that no Worker named `account` or `account-dev` already exists in the Cloudflare account (a deploy would replace it). After it: `pnpm --dir apps/account exec wrangler deployments list` (and with `--env prod`) shows one deployment. Nothing calls it yet |
| **B: callers switched** | 06–08 | `session-authority-dev` calls `account-dev`, and `blog-dev` binds `ACCOUNTS` to `account-dev`. Either may deploy first: both targets exist, and session-authority still serves its old `Accounts` entrypoint | same for prod | On blog-dev: new login, existing login, display name, delete account, log in again with the same Yahoo! ID (refused), a second browser's session drops at its next page load, `ops-tool session create/validate --env dev`. In Workers Observability: no new 5xx, and validation latency compared with before |
| **C: old code removed** | 09–10 | `session-authority-dev` deploys without `ACCOUNTS_DB` and without the `Accounts` entrypoint | same for prod | Before merging: session-authority's deploy dry-run passes for the default env and for `--env prod` (the command in AGENTS.md), and `apps/blog/wrangler.jsonc` on `main` no longer points `ACCOUNTS` at `session-authority` |

Rollback, fastest option first. No checkpoint changes data, so none needs a data rollback.

| Checkpoint | How to roll back | Why it is safe |
|---|---|---|
| A | Revert the merge, or leave it (nothing calls the new Worker). Deleting the Worker is optional and only on the owner's decision | Remote D1 is untouched. Reverting the move only brings `db/` back |
| B, blog | Revert slice 08 on `develop` / `main`, which redeploys the old binding. For speed, roll back to the previous version in the dashboard (Workers → blog → Deployments) | session-authority still serves the old `Accounts` entrypoint against the same D1 |
| B, session-authority | Revert slices 06–07, or `pnpm --dir apps/session-authority exec wrangler rollback --env prod` | The old code still has `ACCOUNTS_DB`. Rolling back brings back only the two deleted-account bugs |
| C | Revert slices 09–10 | Restores the `Accounts` entrypoint and the D1 binding. The DO migrations are unchanged |

Nobody deploys by hand during the split, except dry-runs. Deploys come from the workflows only.

## Test policy

Rules (from the backend convention and the owner's 2026-12-13 policy):

- Main cases plus a few edge cases only: for one behavior, one success test plus one to three failure or edge tests. No tests for coverage.
- Integration tests first: call the RPC entrypoint (or `fetch`) against the real local D1 / DO. Do not mock D1 or DO. The only allowed fake is another service's binding (a fake that satisfies the contract type).
- Do not test getters, types, simple mappings, framework or D1 behavior, how many times a mock was called, or the same behavior a second time at another layer.
- Write tests for the installed versions (`@cloudflare/vitest-pool-workers` 0.8 / `vitest` 3).
- Every PR that deletes or weakens a test lists the deleted test, the behavior it checked, and the test that checks it now (or "none").
- Every completion report pastes the command and its real output: `pnpm --dir apps/account test`, `pnpm --dir apps/session-authority test`, `pnpm --dir apps/blog test`.

### account Worker (`apps/account/test/accounts.test.ts`, slice 04)

The schema comes from the real migration files (`readD1Migrations` + `applyD1Migrations`), so the tests no longer use a hand-written copy of the schema. Callers are self service bindings with `props.caller` (`blog`, `session-authority`, `other`), as in session-authority's `vitest.config.ts` today.

1. register → getByIdentity → updateDisplayName (trimmed; `onboarding` → `active`) → delete → getByIdentity shows `deleted`.
2. Registering the same identity twice returns the same `accountId`.
3. Unknown account: `getByIdentity`, `updateDisplayName` and `delete` → `account_not_found`.
4. `updateDisplayName` on a deleted account → `account_unavailable`.
5. `recordLogin` sets `last_login_at` on an active account; deleted → `account_unavailable`; unknown → `account_not_found`.
6. `checkUsable`: active → `ok`; deleted → `account_unavailable`.
7. Caller check: `blog` cannot call `recordLogin`, `session-authority` cannot call `register`, no `props` → `caller_not_allowed`.
8. A blank or non-string argument → `invalid_argument` (one representative method).

### session-authority (slices 06, 07, 09)

`ACCOUNTS` is bound to a fake auxiliary Worker, `test/fake-account-worker.js`. It is plain JS (auxiliary Workers cannot be TypeScript) and keeps no state. It answers by `accountId` prefix:

| Prefix | `recordLogin` | `checkUsable` |
|---|---|---|
| `missing-` | `account_not_found` | `account_not_found` |
| `deleted-` | `account_unavailable` | `account_unavailable` |
| `gone-later-` | `ok` | `account_unavailable` |
| `throw-` | throws | throws |
| anything else | `ok` | `ok` |

- Slice 06: "returns 404 when account does not exist" uses `missing-…`. "Deletes the created session when last login update fails" is replaced by "returns 403 `account_unavailable` for a deleted account and creates no session". The 5xx error-logging tests use `throw-…` instead of the `fail_last_login_update` trigger. `createSession` in `test-utils.ts` no longer inserts a `users` row. In `rpc.test.ts`, the Sessions "unknown account" case uses `missing-…`.
- Slice 07 adds two tests: validation returns 401 `account_unavailable` for a `gone-later-…` session, and validation fails (no 2xx) when the account Worker throws.
- Slice 09 deletes these tests:

| Deleted | Behavior it checked | Checked now by |
|---|---|---|
| The `GET /accounts/:provider/:provider_user_id`, `POST /accounts`, `PUT /accounts/:accountId` and `DELETE /accounts/:accountId` blocks in `session-authority.test.ts` | HTTP account routes (removed) | account tests 1–4 (same behavior over RPC) |
| "returns 401 when auth headers are missing for account lookup" | missing HMAC headers | "returns 401 when auth headers are missing" (duplicate) |
| "accepts the same signature regardless of query param order", "rejects a request whose query string was tampered with after signing" | query canonicalization over HTTP (`/accounts` was the only GET route) | the `canonicalizeQuery` unit tests in `auth.test.ts`. Over HTTP: none, because no route takes a query any more |
| The `Accounts` block in `rpc.test.ts`, and its cases in "non-string arguments" and "caller check" | the `Accounts` RPC inside session-authority | account tests 7–8 |

### blog (slice 08)

Update the mocks in `app/lib/session-authority.test.ts` to the `{ ok, value }` shape, and add one test: an `ok: false` from `ACCOUNTS` becomes `SessionAuthorityError` with the mapped status (`account_not_found` → 404, so `getAccountByIdentity` still returns `null`).

## Slice table

Branches are named `slice/account-split/NN-<name>`. Each PR targets `feature/account-split`, stacked when a prerequisite is not merged yet. File counts leave out `pnpm-lock.yaml`, generated files (`worker-configuration.d.ts`), pure renames and whole-file deletions.

| # | Name | Purpose (one sentence) | Files | Prerequisite | Kind |
|---|---|---|---|---|---|
| 01 | design-doc | This document. | `docs/design-doc/20261214_account_service_split/index.md` | — | doc |
| 02 | contracts | Add the type-only `@blog/contracts/account` package that both sides will import; nothing uses it yet. | `packages/contracts/package.json`, `packages/contracts/src/account.ts`, `pnpm-lock.yaml`. The spike result (subpath import and type check from session-authority's `moduleResolution: "node"` and from the blog) goes in the PR description | 01 | types (additive) |
| 03 | db-move | Move the account D1 config and migrations into `apps/account/` without changing a byte of SQL, after confirming zero pending migrations. | rename `db/migrations/users/0001_create_user_tables.sql` and `0002_move_last_login_to_users.sql` → `apps/account/migrations/`; rename and edit `db/wrangler.jsonc` → `apps/account/wrangler.jsonc`; new `apps/account/package.json` (wrangler + `db:migrations:*`); `package.json` (drop `db:accounts:*` and `wrangler`); `apps/session-authority/package.json` (`--persist-to ../account/.wrangler/state`); `AGENTS.md` (D1 section); `README.md` (local setup, `db/` row); `pnpm-lock.yaml` | 01 | mechanical |
| 04 | account-worker | Add the account Worker: the `Accounts` RPC with today's behavior plus `recordLogin` / `checkUsable`, and its integration tests. | `apps/account/src/index.ts`, `src/accounts/account.ts`, `src/accounts/account.service.ts`, `src/accounts/account.repo.ts`, `test/accounts.test.ts`, `test/apply-migrations.ts`, `test/env.d.ts`, `test/tsconfig.json`, `vitest.config.ts`, `tsconfig.json`, `wrangler.jsonc` (main, names, `workers_dev` / `preview_urls`), `package.json` (scripts, devDeps); generated `worker-configuration.d.ts`; `pnpm-lock.yaml`. 12 files and about 400 lines: over the 10-file target, but one unit (the code and the tests that prove it) | 02, 03 | behavior (additive) |
| 05 | account-deploy | Deploy the account Worker from `develop` (dev) and `main` (prod), the same way as session-authority. | `.github/workflows/deploy-account.yml` (paths: `apps/account/**`, `packages/contracts/**`, root `package.json`, lockfile, workspace file; runs the tests, then deploys the default env on `develop` and `--env prod` on `main`), `apps/account/README.md` | 04 | config |
| — | **Checkpoint A** | merge to `develop` → dev; release to `main` → prod | | 02–05 | |
| 06 | sa-login-via-account | session-authority creates sessions through `ACCOUNTS.recordLogin`, which also refuses deleted accounts. | `apps/session-authority/wrangler.jsonc` (`services`: `ACCOUNTS` → `account-dev` / `account`, entrypoint `Accounts`, `props.caller: "session-authority"`), `src/types.ts` (`Env.ACCOUNTS: AccountRpc`, add `account_unavailable`, drop `account_last_login_update_failed`), `src/handlers/session.handler.ts` (create path), `package.json` (`@blog/contracts`), `tsconfig.json` (only if the spike needs `moduleResolution: "bundler"`), `vitest.config.ts` (auxiliary fake Worker + `ACCOUNTS`), `test/fake-account-worker.js`, `test/intergration-test/session-authority.test.ts`, `rpc.test.ts`, `test-utils.ts`; generated `worker-configuration.d.ts`; `pnpm-lock.yaml`. Deploy dry-run for both envs | 02, checkpoint A in prod | behavior |
| 07 | sa-validate-checks-account | `Sessions.validate` rejects sessions whose account is no longer usable. | `src/handlers/session.handler.ts` (validate path), `test/intergration-test/session-authority.test.ts` | 06 | behavior |
| 08 | blog-switch | Point the blog's `ACCOUNTS` binding at the account Worker and use the contract types. | `apps/blog/wrangler.jsonc` (both envs), `apps/blog/app/lib/session-authority.ts` (account types from `@blog/contracts/account`, `{ ok, value }` unwrap with the code→status map), `app/lib/session-authority.test.ts`, `apps/blog/package.json`; `pnpm-lock.yaml` | 02, checkpoint A in prod | wiring |
| — | **Checkpoint B** | merge to `develop` → dev; release to `main` → prod | | 06–08 | |
| 09 | sa-remove-accounts | Remove accounts from session-authority: the `Accounts` entrypoint, the `/accounts*` routes, the account domain, the D1 binding and their tests. | delete `src/domain/accounts.service.ts` and `src/handlers/account.handler.ts`; edit `src/index.ts`, `src/rpc.ts` (also drops the now unused route params in `callHandler`), `src/types.ts`, `wrangler.jsonc` (drop `d1_databases`), `package.json` (drop `--persist-to`), `vitest.config.ts` (drop `RPC_ACCOUNTS_*`), `test/intergration-test/session-authority.test.ts`, `rpc.test.ts`, `test-utils.ts`, `test-auth-config.ts` (test allow-list); generated `worker-configuration.d.ts`. Mostly deletions. Deploy dry-run for both envs | checkpoint B in prod | removal |
| 10 | docs | Make the docs describe three services. | `README.md` (diagram, project table, local dev with two Workers), `apps/session-authority/README.md`, `AGENTS.md` (project roles, repository shape, test command for `apps/account`, D1 section: only `apps/account` binds D1) | 09 | doc |
| — | **Checkpoint C** | merge to `develop` → dev; release to `main` → prod | | 09–10 | |

Each slice leaves `develop` working if everything up to it were merged. Slices 02–05 add things nobody uses yet. Slices 06–08 switch callers while the old path still exists. Slices 09–10 remove only what nothing calls any more.

Follow-ups, not part of this split:

- The test-tool upgrade to `@cloudflare/vitest-plugin` (its own PR, mostly lockfile).
- The blog-ops-tool doc pointer (D6).
- Dropping `/ops/accounts*` from the production allow-list (D6).
- A clearer callback page for deleted accounts, instead of the generic 401.
- Making registration atomic with `db.batch` instead of manual compensation.
- A PR CI job that runs type checks and tests for all three apps.

## Decisions and rejected options

| Topic | Chosen | Rejected, and why |
|---|---|---|
| Worker name | `account` / `account-dev`, folder `apps/account` | `accounts`: the convention and the report use `apps/account`, even though the RPC and the D1 are plural. `account-service`: longer, and nothing else uses a suffix |
| HTTP `/accounts*` | Do not move; delete in slice 09 | Move them, behind HMAC, to the new Worker: no production caller can reach them, and the account Worker would need HMAC, ReplayGuardDO and secrets for nothing |
| Who links login to the account | session-authority calls `ACCOUNTS.recordLogin` inside `Sessions.create` | The blog calls `recordLogin` and then `Sessions.create`: ops-tool's `/session/create` would skip the check. The account Worker creates sessions: reverses the dependency |
| Order inside `Sessions.create` | `recordLogin` first, then the session | Session first, then update `last_login_at` and delete the session on failure (today): a compensation across services can itself fail, and it is more code for an informational column |
| Other sessions after deletion | `checkUsable` on every validation | Revoke all sessions on delete: needs a new per-user index DO and a DO migration, and misses ops-tool hard deletes. Check only in the blog: every future caller, reactions included, would have to remember it |
| Login after deletion | Refuse (`account_unavailable`) | Re-register as a new account: a product decision that needs the identity row detached. Can be added later |
| Migration files | `git mv` in one slice, merged only after `list --remote` shows zero pending | Copy now and delete `db/` later: two folders could drift, and the remote check gives the same safety before merging |
| Shared types | `packages/contracts`, type-only, subpath exports (owner decision) | `wrangler types` with the provider's config: pulls the provider's implementation into the caller's type check (kept as the fallback). Hand-copied types: what we have today |
| Error shape | `{ ok: true, value } \| { ok: false, error: { code, message } }`; bugs are thrown (owner decision) | Keep `RpcResult` with `status`: the HTTP status is the caller's concern, and the blog maps it in one place |
| Entrypoints | One `Accounts` entrypoint with a per-method caller allow-list (as today) | One named entrypoint per caller: only two methods differ today. Can be added later without breaking anything |
| Integration | Three checkpoints into `develop`, each released before the next | One merge at the end: the workflows run in parallel, so the blog could bind to a Worker that does not exist yet. Chaining workflows with `workflow_run`: CI machinery for a one-time move |
| Registration code | Move as is (manual compensation) | Rewrite with `db.batch` during the move: a behavior change hidden inside a move. Follow-up |
| session-authority tests | Fake auxiliary Worker with no state for `ACCOUNTS` | Run the real account Worker as an auxiliary Worker: it must be built to JS first, and session-authority's tests would then fail on account bugs |
| Tooling | Raw SQL, no Hono, vitest-pool-workers 0.8 kept (owner decisions) | An ORM, Hono or the tool upgrade inside the split: each one doubles the diff |

## Not verified

1. **`@blog/contracts/account` resolution and type check.** session-authority's `tsconfig.json` uses `moduleResolution: "node"`, which ignores `exports` subpaths. The blog uses `bundler`. Neither app has a `typecheck` script. Whether session-authority currently passes `tsc --noEmit` was not checked (`node_modules` is not installed in this worktree). Slice 02's spike decides whether slice 06 switches session-authority to `bundler`. Fallback: `wrangler types`.
2. **RPC to an auxiliary Worker in `@cloudflare/vitest-pool-workers` 0.8**, and whether a `miniflare.serviceBindings` entry overrides the `services` binding read from `wrangler.jsonc`. The docs confirm that auxiliary Workers exist and must be JavaScript. Check this at the start of slice 06. Fallback: give the tests their own wrangler environment without `services`.
3. **What a deploy does when a service binding points at a Worker that does not exist yet.** The checkpoints avoid that situation, so the answer does not change the plan.
4. **Whether the Worker names `account` and `account-dev` are free** in the Cloudflare account. The owner checks before checkpoint A.
5. **Remote migration state** of `accounts-dev` and `accounts-prod-db` (expected: both files applied, nothing pending). The owner checks it in slice 03. Also unconfirmed: whether `migrations list --remote` writes anything. Wrangler may create `d1_migrations` if it is missing, but here it already exists.
6. **The current production value of `SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES`.** Taken from the README (checked 2026-12-13), not read again.
7. **Latency added by `checkUsable`** on every validation (one RPC plus one D1 read). Measured on dev at checkpoint B. If it is too slow, cache the result per session for a short time. That change stays inside session-authority.
8. **Local development with two Workers**: either `wrangler dev -c apps/session-authority/wrangler.jsonc -c apps/account/wrangler.jsonc`, or two `wrangler dev` processes using the dev registry, with RPC to a named entrypoint. Slice 10 documents whichever works.
9. **Both deleted-account problems** (code-reading guide 6-8 and 6-9) were confirmed by reading the code on `develop`, not by running it. The slice 06/07 tests and the checkpoint B manual check cover them.
10. **blog-ops-tool's dev `database_name` is `accounts-dev-db`**, while this repo says `accounts-dev`. The `database_id` values match. Whether the name mismatch matters for `wrangler d1 execute ACCOUNTS_DB` is unknown. This split does not change it.
11. **Rollback details**: whether a rollback from the dashboard or with `wrangler rollback` is blocked by anything in these Workers (for example, bindings that changed between versions). Reverting the merge commit is the method known to work.
