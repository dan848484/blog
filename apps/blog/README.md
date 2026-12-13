# apps/blog

Next.js blog for [dan-dev.me](https://dan-dev.me), built with [vinext](https://github.com/cloudflare/vinext) and deployed as the Cloudflare Worker `blog` (`blog-dev` for the dev environment). See the [root README](../../README.md) for the overall architecture.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm --filter blog dev:vinext` | Vite dev server on port 3001 (Workers runtime) |
| `pnpm --filter blog build:vinext` | Production build into `dist/` (what CI deploys) |
| `pnpm --filter blog test` | Vitest |
| `pnpm --filter blog dev` / `build` | Plain Next.js dev / build |

Posts are MDX files in `app/blog/posts/`. `scripts/generate-posts.mjs` compiles them at build time into `app/blog/posts.generated.ts` and `app/blog/post-bodies.generated/` (git-ignored). The posts themselves are not MIT-licensed; see [`app/blog/posts/LICENSE.md`](app/blog/posts/LICENSE.md).

## Configuration

`wrangler.jsonc` defines the Worker. Top level is production; `env.dev` is `blog-dev`.

Secrets (set with `wrangler secret put`, add `--env dev` for `blog-dev`):

- `YAHOO_CLIENT_ID`, `YAHOO_CLIENT_SECRET`: Yahoo! JAPAN ID (OIDC) application credentials

Plain vars in `wrangler.jsonc`: `YAHOO_REDIRECT_URI`, `YAHOO_DISCOVERY_URL`, `YAHOO_AUTHORIZATION_ENDPOINT`, `YAHOO_SCOPE`. Optional: `SESSION_TTL_SEC` (session lifetime in seconds, default 7 days).

### Calling session-authority

On Cloudflare Workers the blog calls `session-authority` through the Service Bindings `SESSIONS` and `ACCOUNTS` (Workers RPC). No client ID or secret is involved, and a missing binding is an error.

Outside Workers (for example `next dev`) `app/lib/session-authority.ts` falls back to the HMAC-signed HTTP API. That path needs these variables, for example in `apps/blog/.env.local` (never commit it):

- `SESSION_AUTHORITY_ORIGIN`: origin of a running session-authority, e.g. `http://localhost:8787`
- `SESSION_AUTHORITY_CLIENT_ID`, `SESSION_AUTHORITY_CLIENT_SECRET`: HMAC client credentials configured on session-authority

The fallback is scheduled for removal; see the [Service Binding authentication design](../../docs/design-doc/20261124_service_binding_authentication/index.md).
