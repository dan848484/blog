# Service Binding Authentication

> **Implementation status (checked 2026-12-13):** Partly implemented. Phases A and B are done: `session-authority` exposes RPC entrypoints and the blog on Workers calls them through Service Bindings. Phase C is done: the blog's HMAC fallback and the `next-web` client in `apps/session-authority` were removed once Vercel was deleted (2026-12-13). Only the `ops-tool` HMAC client remains. The text below is the historical plan and still describes the Vercel period.

## Status

Proposed. This supersedes [Server-to-Server Authentication](../20260318_server_to_server_authentication/index.md) for callers that run on Cloudflare Workers. The HMAC scheme in that document stays in place for callers outside Cloudflare (today: `ops-tool`, and the Vercel-hosted blog until the migration completes).

The overall Cloudflare migration plan lives in a separate document (`docs/design-doc/20261124_cloudflare_migration/index.md`). This document covers authentication between our services only.

**Order (owner decision, 2026-11-29):** Phases A and B below are done **before** Stage 4 (route cutover) of the migration. The blog on Cloudflare calls `session-authority` over the Service Binding from the start, and `SESSION_AUTHORITY_CLIENT_ID` / `SESSION_AUTHORITY_CLIENT_SECRET` are never registered on Cloudflare. Only the Vercel blog keeps HMAC, until Vercel is removed and Phase C deletes it.

Facts below marked with a source were checked against the official Cloudflare documentation on 2026-11-24. Anything not confirmed is marked **Not verified**.

## Context

### What exists today

The blog (Next.js) calls `session-authority` (Worker) over public HTTPS. Every request carries four headers (`apps/blog/app/lib/session-authority.ts`, verified by `apps/session-authority/src/auth.ts`):

- `x-client-id`: which caller (`next-web` or `ops-tool`)
- `x-timestamp`: Unix seconds, accepted within ±300 s
- `x-nonce`: random token, 16–128 URL-safe characters
- `x-signature`: HMAC-SHA256 over `METHOD \n path \n canonical-query \n timestamp \n nonce \n raw-body`

The Worker then:

1. looks up the secret for the client ID (`SESSION_AUTH_CONFIG_*` bindings),
2. checks the timestamp window,
3. checks that the client may use the route (`*_ALLOWED_ROUTES`),
4. recomputes the HMAC and compares it in constant time,
5. claims `clientId:nonce` in `ReplayGuardDO` so a captured request works only once.

`ops-tool` (`~/Documents/Projects/blog-ops-tool/src/hmac.ts`) signs the same way with client ID `ops-tool`, and is allowed `/session/debug` only.

### What HMAC protects

| Threat | How HMAC protects today |
| --- | --- |
| Impersonation (an unknown party calls the API) | Only holders of the shared secret can produce a valid signature. Unknown client IDs are rejected. |
| Tampering (path, query, or body altered in transit or by a proxy) | Method, path, canonical query, and body are all signed. |
| Replay (captured request sent again) | Timestamp window plus single-use nonce in `ReplayGuardDO`. |
| Over-broad access (one caller using another's routes) | Per-client `allowed routes`. |
| Secret exposure on the wire | The secret is never sent, only the signature. |

### Why change

The blog is moving to Cloudflare Workers. Once both ends are Workers in the same account, the request does not need to cross the public internet at all. HMAC then costs us: two copies of canonicalization code that must stay identical, secrets to rotate, a Durable Object read/write per request for nonces, and extra CPU per call.

### Facts about Service Bindings

All checked 2026-11-24.

- A Service Binding lets one Worker call another "without going through a publicly-accessible URL". A Worker can be deployed so it "is not reachable via the public Internet, and can only be reached via an explicit Service binding that another Worker declares". Source: <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/>
- Two interfaces: RPC (`env.BINDING.method(arg)`, recommended for most uses) and HTTP (`env.BINDING.fetch(request)`). Same source.
- RPC methods are public methods of a class extending `WorkerEntrypoint`; they can be called by Workers in the same account that declare a binding to it. Named entrypoints are selected with `entrypoint` in the binding. Sources: <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/>, <https://developers.cloudflare.com/workers/wrangler/configuration/> (Service bindings section)
- Over RPC, instance properties of `WorkerEntrypoint`/`RpcTarget` classes are never exposed, only methods and getters declared on the class. Plain objects are passed by value. Source: <https://developers.cloudflare.com/workers/runtime-apis/rpc/visibility/>
- Pricing: no extra request fee. A call from Worker A to Worker B is billed as one request plus the total CPU time of both (Workers Standard plan). Source: <https://developers.cloudflare.com/workers/platform/pricing/#service-bindings>
- Latency: documented as "zero overhead or added latency"; by default both Workers run on the same thread of the same server. No numeric figure is published on that page (**Not verified**: measured latency in our setup).
- The binding's `service` for a named environment is `<worker-name>-<env>`. Source: wrangler configuration page above. In this repo the default (dev) environment deploys as `session-authority-dev` and production as `session-authority`.
- `ctx.props` can be set in the caller's binding config (`services[].props`). The callee reads it as `this.ctx.props`. Cloudflare states it "can only be set by someone who has permission to edit and deploy the worker to which it is being delivered" and that no signatures are needed. Source: <https://developers.cloudflare.com/workers/runtime-apis/context/#props>
- Cloudflare Access context (`ctx.access`) is not propagated across Service Bindings, for HTTP or RPC. Do not treat a downstream invocation as authenticated by the caller's Access context. Source: <https://developers.cloudflare.com/workers/configuration/cloudflare-access/#ctxaccess-limitations>
- Closing the public surface:
  - `workers_dev: false` disables the `workers.dev` route. It does not disable Version URLs, Preview URLs, or Deployment URLs. Source: <https://developers.cloudflare.com/workers/configuration/routing/workers-dev/>
  - Setting `preview_urls: false` disables Version/Preview URLs. If omitted, Wrangler does not change an existing setting. Wrangler 4.44.0+ defaults the preview URL setting to match `workers_dev` when none exists. Sources: <https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/>, <https://developers.cloudflare.com/changelog/post/2025-10-23-preview-url-default-behavior/>
  - A Worker with no `routes` and no custom domain has no other public entry point. This follows from the documentation above but I did not find a sentence stating it directly (**Not verified** as an explicit guarantee).
  - Cloudflare's own example for a Worker that must not be public sets both `"workers_dev": false` and `"preview_urls": false`. Source: <https://developers.cloudflare.com/cloudflare-one/traffic-controls/integrate-workers/forward-traffic/>
- Same-zone fetch: a Worker's global `fetch()` to another Worker on a route or `workers.dev` on the same zone fails (error 1042) unless the `global_fetch_strictly_public` compatibility flag is used. A Worker on a Custom Domain is exempt from this limitation. Sources: <https://developers.cloudflare.com/workers/observability/errors/>, <https://developers.cloudflare.com/workers/configuration/routing/custom-domains/#worker-to-worker-communication>, <https://developers.cloudflare.com/workers/platform/limits/#worker-to-worker-subrequests>
- Local development: `wrangler dev -c ./app/wrangler.jsonc -c ./api/wrangler.jsonc` runs several Workers in one session; the first config is primary and the rest are reachable only through service bindings. Separate `wrangler dev` sessions can also reach each other (a binding shows `[connected]` or `[not connected]`). The page marks multi-config as experimental. Sources: <https://developers.cloudflare.com/workers/local-development/multi-workers/>, <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/#local-development>
- Testing: `@cloudflare/vitest-pool-workers` (this repo uses `^0.8.53`) provides `cloudflare:test`; it supports `ctx.exports` to call an entrypoint directly in unit tests. A separate `createTestHarness()` API exercises several Workers together and can replace a binding with a test Worker (`bindingOverrides`). Sources: <https://developers.cloudflare.com/workers/testing/>, <https://developers.cloudflare.com/changelog/post/2025-12-16-vitest-ctx-exports-support/>, <https://developers.cloudflare.com/workers/testing/test-harness/prepare-test-state/>. **Not verified**: whether `ctx.exports` and the harness work with the pinned `0.8.x` version (the changelog entry does not state a minimum version for `ctx.exports`; the harness requirements were not checked).
- Version Overrides (`Cloudflare-Workers-Version-Overrides` header) work only for `fetch()`-based binding calls, not RPC. Source: <https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/>
- Access for non-browser callers: a Service Auth policy accepts a service token sent as `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers; the origin should validate the `Cf-Access-Jwt-Assertion` JWT (signature, issuer, audience) rather than only check that it exists. Sources: <https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/>, <https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/>

### Not verified (affects the design)

- Which `session-authority` a PR preview of the blog binds to. A binding names a Worker (`service`), so a preview version of the blog should reach whatever is deployed under that name. I did not find documentation on how bindings are resolved for uploaded versions or preview aliases of the *caller*. This must be checked in the first preview run.
- Whether an Access application placed in front of a Worker's public hostname is also applied to Service Binding calls. The `ctx.access` page implies Access context is not propagated, but I did not find an explicit statement that binding calls bypass Access.
- Real latency and CPU cost of a binding call versus today's HTTPS call in our deployment.
- Whether the blog framework used on Workers (vinext or OpenNext, decided in the migration document) exposes `env` bindings to server code in a way that matches the examples here.

## Decision

### 1. Callers and methods

| Caller | Path to `session-authority` | Authentication |
| --- | --- | --- |
| Blog (on Workers) | Service Binding, RPC | The binding itself plus `ctx.props` naming the caller. No HMAC. |
| Reaction Worker (future) | Service Binding, RPC | Same, with its own binding and props. |
| `ops-tool` (local CLI, outside Cloudflare) | Public HTTPS to the existing `fetch` handler | HMAC kept, for client `ops-tool` and `/session/debug` only (see section 3). |
| Blog on Vercel (until migration ends) | Public HTTPS | HMAC, client `next-web`, unchanged. |

### 2. API shape: RPC with named entrypoints (recommended)

Use `WorkerEntrypoint` classes, one per concern, matching the entrypoint names proposed in the TypeScript baseline report: `Sessions` and `Accounts`. Calls take positional arguments (this repository prefers positional arguments over an options object, and RPC arguments must be plain structured-cloneable values anyway):

```ts
export class Sessions extends WorkerEntrypoint<Env, CallerProps> {
  async create(userId: string, ttlSec: number): Promise<CreatedSession> { /* ... */ }
  async validate(sessionId: string): Promise<ValidatedSession> { /* ... */ }
  async logout(sessionId: string): Promise<LoggedOutSession> { /* ... */ }
}
```

The caller declares:

```jsonc
"services": [
  { "binding": "SESSIONS", "service": "session-authority", "entrypoint": "Sessions",
    "props": { "caller": "blog" } }
]
```

Why RPC rather than keeping `fetch` with today's paths:

| | RPC | `fetch` with existing paths |
| --- | --- | --- |
| Change size | New entrypoint classes; handlers can be reused behind them | Smallest: caller swaps `fetch(url)` for `env.X.fetch(new Request(...))` |
| Authentication surface | No URL, no headers to forge; caller identity from `ctx.props` | Still an HTTP handler that must decide whether to trust headers |
| Public reachability | RPC entrypoints are not served on any URL | The `fetch` handler is also what `workers.dev` serves, so the same code is public unless the URL is closed |
| Per-caller permissions | Different entrypoint or props per caller, checked per method | Needs the `allowed routes` table to survive |
| Types | Shared interface types | Hand-written JSON shapes |
| Version Overrides | Not available over RPC | Available |
| Rollback to HTTP | Needs the old handler to remain | Trivial |

The main cost is that RPC changes the contract on both sides at once; the `fetch` route keeps the existing handler and tests. We accept that because the `fetch` handler stays alive for `ops-tool` and the Vercel period anyway, so rollback does not depend on RPC. Handlers keep their current JSON error envelope (`{ error: { errorType, message } }`). **Confirmed while implementing Phase A (2026-11-30, vitest-pool-workers 0.8.71 / workerd; not kept as a test, because it would need an entrypoint that throws only for the test):** custom properties on a thrown `Error` (`errorType`, `status`) do **not** reach the caller; only `name` and `message` do (the message arrives prefixed with the class name). So the entrypoints do not throw for expected failures. They return `{ ok: true, data }` or `{ ok: false, error: { errorType, status, message } }` (`RpcResult` in `apps/session-authority/src/rpc.ts`), and the blog's client turns `ok: false` into its `SessionAuthorityError`.

Exposing `Accounts` follows the same pattern; this document does not change its design.

### 3. `ops-tool`: keep HMAC for now (recommended), consider an Access service token later

`ops-tool` runs on a laptop, so it cannot use a binding. Options:

| | A. Keep HMAC (client `ops-tool`) | B. Cloudflare Access service token |
| --- | --- | --- |
| Changes needed | None in `ops-tool`. In `session-authority` keep `auth.ts` and `ReplayGuardDO`, drop the `next-web` client. | New public hostname (Custom Domain or route) for the Worker, Zero Trust enabled, an Access application with a Service Auth policy, a service token, and JWT validation in the Worker. `ops-tool` sends two headers instead of signing. |
| Protects against impersonation | Yes, if the secret is safe | Yes, at Cloudflare's edge before the Worker runs |
| Tampering | Signed body and path | Not signed. Relies on TLS only |
| Replay | Nonce + DO | Not prevented; a leaked token is replayable until revoked or expired |
| Operations | One secret, rotated by hand | One service token, rotated by hand; one more Cloudflare product to maintain |
| Keeps `ReplayGuardDO` | Yes | Could be removed |
| Risk | Two copies of canonicalization code remain | Unverified interaction between Access and Service Bindings (see Not verified); Access-protected hostname must not be bypassable via `workers.dev` and Version URLs |

Recommendation: **A**. There is a single caller, one route (`/session/debug`), and no code to write. B removes the last HMAC code but adds Zero Trust setup, JWT validation code, and an unverified interaction, to protect one rarely used route. Revisit B only if `ops-tool` gains more routes or callers, or if we want to delete `ReplayGuardDO`.

Consequence: `session-authority` keeps a public HTTP surface for `ops-tool`, so `workers_dev: false` cannot be the final hardening. What we can do is (a) make the public `fetch` handler serve only `/session/debug`, rejecting every other route with 404 before authentication, and (b) set `preview_urls: false` explicitly. The routes used by the blog exist only as RPC.

### 4. What Service Binding changes about each protection

| HMAC protection | With a Service Binding | Residual risk / new caveat |
| --- | --- | --- |
| Impersonation | Only a Worker in our account with a `services` binding to `session-authority` can call the RPC entrypoint. | **A compromised blog Worker, or anyone who can deploy to the account, can call it.** HMAC secrets did not protect against a compromised blog either (as the old design doc noted), but the secret could be rotated without redeploying. Here the equivalent is removing or changing the binding and redeploying. Cloudflare account access (API tokens, GitHub Actions secrets) becomes the real trust root. |
| Tampering | No network hop for an attacker to modify; the call happens inside Cloudflare. | None beyond the above. |
| Replay | There is no request to capture. | None for the binding path. The public `ops-tool` path still needs nonce tracking. |
| Per-client authorization | Separate entrypoints and `ctx.props`, checked per method. | `props` are only as trustworthy as the deploy pipeline. A PR preview's blog Worker is deployed by CI, so CI must not be able to set props to claim a more privileged caller. |
| Secret exposure | No shared secret for this path. | Secrets still exist for `ops-tool` and the Vercel period. |
| Authenticating the end user | Not provided (same as before). | The caller still passes session IDs and user IDs; `session-authority` trusts the calling Worker about them. |

New risks specific to bindings:

- Any Worker given a binding to the `Sessions` entrypoint can call every method on it. Give each caller its own entrypoint class or check `this.ctx.props.caller` per method.
- Preview and production must not share bindings. A preview blog must bind to `session-authority-dev` and never to the production Worker. The preview workflow must set `service` explicitly per environment; this should be enforced in the workflow, not by convention.
- The old `fetch` handler stays reachable by anyone for the routes that remain public, so its HMAC check must not be weakened during the migration.
- Logging: calls over a binding have no `x-client-id`. Log `ctx.props.caller` in the entrypoints so audit trails stay useful.

### 5. Environments and preview

- Environments: dev and prod only. Bindings use `session-authority-dev` for dev and PR previews and `session-authority` for production, selected per Wrangler environment.
- PR previews are created by GitHub Actions and viewed through Cloudflare Access. The blog preview's binding names `session-authority-dev`, so previews share one dev backend and one dev D1 database. Whether this works with the preview mechanism chosen by the migration document is **Not verified** (see above).
- Local development: run `wrangler dev -c apps/blog/... -c apps/session-authority/wrangler.jsonc` in one session (documented as experimental), or two sessions that connect to each other. Existing `pnpm --dir apps/session-authority dev` uses `--persist-to ../../db/.wrangler/state`; the shared persist path must be used for both Workers so that D1 state matches.
- Tests: existing unit/integration tests keep running with `pnpm --dir apps/session-authority test`. Add tests that call each entrypoint method directly (through `ctx.exports` or a `SELF`-style stub) and a test that an unauthorized route on the public handler returns 404. The blog side tests its client with a stub binding object. Multi-Worker end-to-end tests with the integration test harness are optional and not required to ship.

### 6. Migration phases

The phases align with phases A to C in the migration report (`2026-11-21-cf-migration.md`, section 2.3) but are specific to authentication.

**Phase A: add the RPC path, nothing removed.** (Before migration Stage 4.)
Add `Sessions` and `Accounts` entrypoints that reuse existing handlers. Keep the `fetch` handler and HMAC exactly as is. No blog change. Verify with tests and by calling entrypoints from a scratch Worker in dev.

**Phase B: blog on Workers calls over the binding; HMAC still accepted.** (Before migration Stage 4.)
The blog Worker (`blog`, `blog-dev`) is deployed with the binding and uses RPC. It is never given `SESSION_AUTHORITY_CLIENT_ID` / `SESSION_AUTHORITY_CLIENT_SECRET`. The Vercel deployment, which still serves `dan-dev.me` until Stage 4, keeps using HMAC over HTTPS. The `next-web` secret stays configured on `session-authority` for Vercel. Compare error rates and latency between the two paths while both run.

*As implemented (Phase B):* `apps/blog/wrangler.jsonc` declares two Service Bindings, `SESSIONS` (entrypoint `Sessions`) and `ACCOUNTS` (entrypoint `Accounts`), both with `props: { caller: "blog" }`. The service is `session-authority` at the top level and `session-authority-dev` in `env.dev` (`services` is not inherited). `SESSION_AUTHORITY_ORIGIN` is removed from `vars`. `app/lib/session-authority.ts` keeps its exports and error type; on Workers (`navigator.userAgent === "Cloudflare-Workers"`) it lazily imports `env` from `cloudflare:workers` (with `webpackIgnore` / `turbopackIgnore`, so `next build` on Vercel never resolves it) and calls the bindings, mapping `{ ok: false }` to `SessionAuthorityError`. Elsewhere (Vercel) it uses the HMAC client unchanged. On Workers a missing binding throws instead of falling back to HMAC.

**Phase C: remove HMAC for the blog.**
Conditions to start, all required:

1. Vercel no longer serves production traffic and its DNS record is gone.
2. For 7 consecutive days, `session-authority` logs show zero requests with `x-client-id: next-web` (log this client ID as a counter before then).
3. Blog error rate over the binding is no worse than the HTTPS baseline.
4. A dev-environment rehearsal of rollback (below) has succeeded.

Then remove: the `next-web` client config and secret, `app/lib/session-authority.ts` signing code (replaced by the binding client), and the public handler's session routes. Keep `/session/debug` and the `ops-tool` client.

**Rollback**

- Phase B: the Cloudflare blog has no HMAC secret (owner decision 2026-11-29), so restoring the code and `SESSION_AUTHORITY_ORIGIN` alone fails with `Missing session-authority configuration`. A rollback needs both: (1) the owner registers `SESSION_AUTHORITY_CLIENT_ID` / `SESSION_AUTHORITY_CLIENT_SECRET` as Secrets on the Worker (`blog`, and `blog-dev` if affected; values from Vercel), and `SESSION_AUTHORITY_ORIGIN` is set; (2) a deploy of the code that goes back to the HTTP (HMAC) client, with the binding removed. Possible because the HMAC code in git and the `next-web` secret on `session-authority` are untouched until Phase C. The Vercel blog is unaffected by a Phase B rollback.
- Phase C: revert the removal commit and re-set the `next-web` secret with `wrangler secret put ... --env prod`. Keep the old secret value recorded in the team's password store until Phase C has been stable for 30 days. Keep a note that a rollback needs both a code deploy and a secret.

### 7. What can be deleted, and what stays

| Item | After Phase C |
| --- | --- |
| `next-web` HMAC client, secret, allowed routes | Deleted |
| HMAC signing code in `apps/blog/app/lib/session-authority.ts` | Deleted, replaced by a binding client |
| `canonicalizeQuery` duplicate in blog | Deleted (the "must stay identical" comment goes with it) |
| `ops-tool` HMAC client and `auth.ts` verification | **Stays** (decision 3A) |
| `ReplayGuardDO` | **Stays**, but now guards only `ops-tool`. It can be removed if `ops-tool` moves to Access (3B) or if the debug route is removed. |
| `REPLAY_GUARD` DO binding and migrations `v3` | Stay with the DO. Do not delete the migration history while the class exists. |
| Allowed-routes table | Reduced to the `ops-tool` entry |
| Public session routes | Removed from the `fetch` handler |

## Open questions

Each has a recommendation; none blocks Phase A.

1. **Is the `fetch` handler narrowed to `/session/debug` in the same change that adds RPC, or only in Phase C?** Options: now, or in Phase C. Recommend **Phase C**, so Phase B can fall back to HTTPS.
2. **One entrypoint per caller (`SessionsForBlog`, `SessionsForReactions`) or one entrypoint with `ctx.props.caller` checks?** Recommend **one entrypoint with a per-method caller allow-list**, because only two callers are expected and it keeps the type surface single.
3. **Should the blog's PR previews share the dev session-authority and dev D1, or should CI deploy a throwaway session-authority per PR?** Recommend **share dev**, because a per-PR backend multiplies D1/DO setup and the AGENTS.md D1 synchronization rules. Cost: previews can interfere with each other's test data.
4. **Move `ops-tool` to an Access service token now, later, or never?** Recommend **later** (see 3).
5. **Do we require the blog to pass already-validated session IDs, or should `Sessions.validate` also accept a caller-supplied user ID for cross-checking?** Recommend **session ID only**, as today, to keep the contract unchanged for migration.

## Sources

All accessed 2026-11-24.

- Service bindings overview: <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/>
- Service bindings RPC: <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/>
- RPC visibility rules: <https://developers.cloudflare.com/workers/runtime-apis/rpc/visibility/>
- Wrangler configuration (services): <https://developers.cloudflare.com/workers/wrangler/configuration/>
- Context API (`props`): <https://developers.cloudflare.com/workers/runtime-apis/context/>
- Pricing: <https://developers.cloudflare.com/workers/platform/pricing/>
- `workers.dev`: <https://developers.cloudflare.com/workers/configuration/routing/workers-dev/>
- Version URLs: <https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/>
- Preview URL defaults changelog: <https://developers.cloudflare.com/changelog/post/2025-10-23-preview-url-default-behavior/>
- Non-public Worker example: <https://developers.cloudflare.com/cloudflare-one/traffic-controls/integrate-workers/forward-traffic/>
- Custom Domains (Worker-to-Worker): <https://developers.cloudflare.com/workers/configuration/routing/custom-domains/>
- Errors (1042): <https://developers.cloudflare.com/workers/observability/errors/>
- Limits (Worker-to-Worker subrequests): <https://developers.cloudflare.com/workers/platform/limits/>
- Multiple Workers in local development: <https://developers.cloudflare.com/workers/local-development/multi-workers/>
- Testing overview and harness: <https://developers.cloudflare.com/workers/testing/>, <https://developers.cloudflare.com/workers/testing/test-harness/prepare-test-state/>
- `ctx.exports` in Vitest: <https://developers.cloudflare.com/changelog/post/2025-12-16-vitest-ctx-exports-support/>
- Version overrides: <https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/>
- Access for Workers and `ctx.access` limitations: <https://developers.cloudflare.com/workers/configuration/cloudflare-access/>
- Access service tokens: <https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/>
- Validate Access JWTs: <https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/>
