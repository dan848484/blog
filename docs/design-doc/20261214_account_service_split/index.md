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
