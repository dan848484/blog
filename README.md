# blog

Source of [dan-dev.me](https://dan-dev.me), a personal tech blog with a small member area (sign in with Yahoo! JAPAN ID, set a display name).

It is served by Cloudflare Workers: a Next.js app (the Worker `blog`) and a separate Worker that owns sessions and accounts. The previous Vercel deployment is kept only as a rollback target and receives no traffic; it is due to be deleted in Stage 6 of the migration plan.

## Architecture

```mermaid
flowchart LR
  Browser --> Blog["blog (Worker)<br/>Next.js on vinext"]
  Blog -- "Service Binding (RPC)" --> SA["session-authority (Worker)"]
  SA --> DO["Durable Objects<br/>sessions, replay guard"]
  SA --> D1[("D1<br/>accounts")]
  Blog -. "images (public URL)" .-> R2[("R2<br/>blog-images.dan-dev.me")]
  Blog -. "OIDC" .-> Yahoo["Yahoo! ID"]
```

| Path | Role |
| --- | --- |
| `apps/blog` | Next.js blog (MDX posts, RSS, sitemap, OG images, membership pages), built with [vinext](https://github.com/cloudflare/vinext) and deployed as the Worker `blog` |
| `apps/session-authority` | Worker with Durable Objects and D1 for session issuance/validation and account registration. The blog calls it through Service Bindings (Workers RPC) |
| `db/` | D1 configuration and SQL migrations (`db/migrations/`) shared by the Worker |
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

# 1. Create the local D1 database (first time only; stored under db/.wrangler/)
pnpm db:accounts:migrations:apply:local

# 2. session-authority on http://localhost:8787 (Worker name: session-authority-dev)
pnpm --dir apps/session-authority dev

# 3. In another terminal: the blog on http://localhost:3001
CLOUDFLARE_ENV=dev pnpm --filter blog dev:vinext
```

`CLOUDFLARE_ENV=dev` matters. Without it the blog uses the top-level (production) `wrangler.jsonc`, whose Service Bindings point at `session-authority`, while step 2 runs `session-authority-dev`. Session calls then fail with `Worker "session-authority" not found`. With `CLOUDFLARE_ENV=dev` the bindings resolve (a request with a made-up session cookie got a normal `401`).

Not verified: the Yahoo! ID login flow locally (it needs your own Yahoo! application credentials, see [`apps/blog/README.md`](apps/blog/README.md)), and any signed-in page.

Other environment variables, secrets and the HMAC fallback used outside Workers are described in [`apps/blog/README.md`](apps/blog/README.md) and [`apps/session-authority/README.md`](apps/session-authority/README.md). Each app keeps its own `.env.local` / `.dev.vars`; none are committed.

Checks:

```bash
pnpm --filter blog test
pnpm --dir apps/session-authority test
pnpm --filter blog build:vinext
```

## Deploy

GitHub Actions deploys to Cloudflare:

| Event | Target |
| --- | --- |
| push to `main` | production Workers `blog` and `session-authority` |
| push to `develop` | dev Workers `blog-dev` and `session-authority-dev` |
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

## License

The source code is released under the [MIT License](LICENSE).

The blog content is not: the articles in [`apps/blog/app/blog/posts/`](apps/blog/app/blog/posts/LICENSE.md) and the images they reference are Copyright (c) 2026 dan848484, all rights reserved. Please do not republish them without permission. Third-party files keep their own licenses. The fonts in `apps/blog/app/public/fonts/` are LINE Seed JP, used under the SIL Open Font License 1.1; the license text is in [`apps/blog/app/public/fonts/OFL.txt`](apps/blog/app/public/fonts/OFL.txt) (copied from [line/seed](https://github.com/line/seed)).
