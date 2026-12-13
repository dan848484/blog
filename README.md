# blog

Source of [dan-dev.me](https://dan-dev.me), a personal tech blog with a small member area (sign in with Yahoo! JAPAN ID, set a display name).

It is served by Cloudflare Workers: a Next.js app (the Worker `blog`) and two small services behind it, one for sessions (`session-authority`) and one for accounts (`account`).

## Architecture

```mermaid
flowchart LR
  Browser --> Blog["blog (Worker)<br/>Next.js on vinext"]
  Blog -- "Service Binding (RPC)" --> SA["session-authority (Worker)"]
  Blog -- "Service Binding (RPC)" --> ACC["account (Worker)"]
  SA -- "Service Binding (RPC)<br/>recordLogin / checkUsable" --> ACC
  SA --> DO["Durable Objects<br/>sessions, replay guard"]
  ACC --> D1[("D1<br/>accounts")]
  Blog -. "images (public URL)" .-> R2[("R2<br/>blog-images.dan-dev.me")]
  Blog -. "OIDC" .-> Yahoo["Yahoo! ID"]
```

| Path | Role |
| --- | --- |
| `apps/blog` | Next.js blog (MDX posts, RSS, sitemap, OG images, membership pages), built with [vinext](https://github.com/cloudflare/vinext) and deployed as the Worker `blog` |
| `apps/session-authority` | Worker with Durable Objects for session issuance and validation. The blog calls it through Service Bindings (Workers RPC). It asks the account Worker before it creates a session or accepts one |
| `apps/account` | Worker that owns accounts (D1 `accounts-dev` / `accounts-prod-db`, SQL migrations in `apps/account/migrations/`). No public URL: the blog and session-authority call its `Accounts` RPC |
| `packages/contracts` | Type-only RPC contracts shared by the apps (`@blog/contracts/account`) |
| `docs/design-doc/` | Design documents (see below) |

## Tech

- Next.js 16 / React 19 / Tailwind CSS 4 / MDX, run on Cloudflare Workers with vinext and Vite
- Cloudflare Workers, Durable Objects, D1, R2, Service Bindings
- TypeScript, Vitest (`@cloudflare/vitest-pool-workers` for the Worker)
- pnpm workspace, GitHub Actions

## Run locally

Requirements: Node.js 24 and pnpm 10.23 (see `packageManager` in `package.json`).

Tried end to end on a clean checkout (everything stays local; nothing touches Cloudflare):

```bash
pnpm install

# 1. Create the local D1 database (first time only; stored under apps/account/.wrangler/)
pnpm --dir apps/account db:migrations:apply:local

# 2. session-authority (http://localhost:8787, Worker session-authority-dev) and the account Worker (account-dev)
#    in one wrangler process, sharing the local D1 from step 1
pnpm --dir apps/session-authority exec wrangler dev -c wrangler.jsonc -c ../account/wrangler.jsonc --persist-to ../account/.wrangler/state

# 3. In another terminal: the blog on http://localhost:3001
CLOUDFLARE_ENV=dev pnpm --filter blog dev:vinext
```

Step 2 needs both configs: session-authority's `ACCOUNTS` Service Binding points at `account-dev`, and the account Worker is the only one that touches D1. Tried: with the three `SESSION_AUTH_CONFIG_OPS_TOOL_*` variables set locally (add `--var NAME:value` flags or a `.dev.vars` file in `apps/session-authority`), a signed `POST /session/create` for an unknown account answered `404 account_not_found`. For an account row inserted into the local D1, it answered `201`. After that row's state was set to `deleted`, `/session/validate` for the earlier session and `/session/create` both answered `account_unavailable` (401 and 403).

`CLOUDFLARE_ENV=dev` matters. Without it the blog uses the top-level (production) `wrangler.jsonc`, whose Service Bindings point at `session-authority` and `account`, while step 2 runs `session-authority-dev` and `account-dev`. Calls then fail with `Worker "…" not found`. With `CLOUDFLARE_ENV=dev` the bindings point at the dev Workers.

Not verified: that the blog's `dev:vinext` process connects to the Workers started in step 2 after the split (it did with `session-authority-dev` alone; only the session-authority and account side was tried again), the Yahoo! ID login flow locally (it needs your own Yahoo! application credentials, see [`apps/blog/README.md`](apps/blog/README.md)), and any signed-in page.

Other environment variables and secrets are described in [`apps/blog/README.md`](apps/blog/README.md) and [`apps/session-authority/README.md`](apps/session-authority/README.md). Each app keeps its own `.env.local` / `.dev.vars`; none are committed.

Checks:

```bash
pnpm --filter blog test
pnpm --dir apps/session-authority test
pnpm --dir apps/account run typecheck
pnpm --dir apps/account test
pnpm --filter blog build:vinext
```

## Deploy

GitHub Actions deploys to Cloudflare:

| Event | Target |
| --- | --- |
| push to `main` | production Workers `blog`, `session-authority` and `account` |
| push to `develop` | dev Workers `blog-dev`, `session-authority-dev` and `account-dev` |
| pull request | preview version of `blog-dev` (`pr-<number>` alias), commented on the PR |

Workflows are in [`.github/workflows/`](.github/workflows/). Runtime configuration lives in each app's `wrangler.jsonc`; secrets are set in Cloudflare, not in GitHub.

## Design documents

Most documents start with an implementation status line. The migration plan tracks its progress in its stage table instead.

| Document | Topic |
| --- | --- |
| [Session management](docs/design-doc/20260120_session_management/index.md) | Cookie-based sessions (browser to blog) |
| [Server-to-server authentication](docs/design-doc/20260318_server_to_server_authentication/index.md) | HMAC request signing between services |
| [Account registration](docs/design-doc/20260426_account_registration/index.md) | Account lifecycle and D1 topology |
| [Image optimization](docs/design-doc/20261123_image_optimization/index.md) | Options for serving optimized images from R2 |
| [Observability](docs/design-doc/20261123_observability/index.md) | Logs, metrics and alerts on Cloudflare |
| [Migration from Vercel to Cloudflare](docs/design-doc/20261124_cloudflare_migration/index.md) | Moving the blog to Workers |
| [Service Binding authentication](docs/design-doc/20261124_service_binding_authentication/index.md) | Replacing HMAC between the blog and session-authority |
| [Account service split](docs/design-doc/20261214_account_service_split/index.md) | Moving accounts into their own Worker (`account`) |

## License

The source code is released under the [MIT License](LICENSE).

The blog content is not: the articles in [`apps/blog/app/blog/posts/`](apps/blog/app/blog/posts/LICENSE.md) and the images they reference are Copyright (c) 2026 dan848484, all rights reserved. Please do not republish them without permission. Third-party files keep their own licenses. The fonts in `apps/blog/app/public/fonts/` are LINE Seed JP, used under the SIL Open Font License 1.1; the license text is in [`apps/blog/app/public/fonts/OFL.txt`](apps/blog/app/public/fonts/OFL.txt) (copied from [line/seed](https://github.com/line/seed)).
