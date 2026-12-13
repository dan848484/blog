# Migrate the Blog from Vercel to Cloudflare Workers

> **Implementation status (checked 2026-12-13):** Stage 6 complete (2026-12-13). Vercel deleted. The body below is the historical plan and is not rewritten.

## Status

Proposed.

Facts marked "verified 2026-11-24" were checked against the official Cloudflare documentation on that date. Anything that could not be checked is marked **Not verified**.

## Context

The blog (`dan-dev.me`, `apps/blog`) is a Next.js app on Vercel. Its backend (`apps/session-authority`) already runs on Cloudflare Workers, Durable Objects and D1. We want the whole stack on Cloudflare, and we want to add the reaction feature afterwards (out of scope here).

Current state (checked 2026-11-23 against the Cloudflare API and `curl`, not re-checked today):

- DNS: `dan-dev.me` is an `A` record to `216.198.79.1` (Vercel), `www` is a `CNAME` to a Vercel DNS name, `blog-images` is a `CNAME` to `public.r2.dev` (R2). All are proxied. The zone is on the Free plan.
- `https://dan-dev.me` returns `Cache-Control: public, max-age=0, must-revalidate` (no `no-transform`).
- `apps/blog` depends on `@vercel/analytics`, `@vercel/speed-insights` and `next/image` with `images.domains: ["blog-images.dan-dev.me"]`. Its environment variables live in Vercel (names only: `SESSION_AUTHORITY_*`, `SESSION_TTL_SEC`, `YAHOO_*`).
- The Next 16 / React 19 upgrade is done in PR #33 (branch `chore/next16-upgrade`, `next ^16.4.6`, `react ^19.3.1`). **This document treats it as already merged.**
- `session-authority` has the default (dev) environment named `session-authority-dev` with D1 `accounts-dev`, and `env.prod` named `session-authority` with `accounts-prod-db`. `env.stg` still exists in `apps/session-authority/wrangler.jsonc` with a placeholder D1 ID; no stg resources exist. It is removed (see decision 3).

Related documents:

- Service Binding authentication (replaces HMAC between the blog and `session-authority`): `docs/design-doc/20261124_service_binding_authentication/index.md` (PR #36). **Owner decision 2026-11-29: Service Binding comes first.** The blog on Cloudflare calls `session-authority` over a Service Binding (RPC) from the start and is never given the HMAC client ID/secret (`SESSION_AUTHORITY_CLIENT_ID` / `SESSION_AUTHORITY_CLIENT_SECRET`). Only the Vercel blog keeps HMAC until it is deleted (that document's Phase C). Phases A and B of that document (RPC entrypoints on `session-authority`; the blog calling them) are done before stage 4.
- Image optimization: PR #32 (separate design doc).
- Observability: PR #34 (separate design doc).

## Decision

### Decisions already made (inputs, not up for debate here)

1. Move `apps/blog` to Cloudflare Workers with **vinext**, after upgrading to Next 16 / React 19 on Vercel.
2. Infrastructure is Cloudflare only. The backend is TypeScript on Workers + Durable Objects + D1 (no Kotlin, no Containers).
3. Only **prod** and **dev** environments. No stg. Keep `session-authority-dev` and D1 `accounts-dev`. The leftover stg configuration (`env.stg` in `apps/session-authority/wrangler.jsonc` and `db/wrangler.jsonc`, the `db:accounts:*:stg` scripts in `package.json`, and the `stg` mention in the D1 rule of `AGENTS.md`) is deleted in a separate PR.
4. PR previews are built by GitHub Actions (`wrangler versions upload`). Previews and dev are visible only to the owner through Cloudflare Access.
5. Images start as `unoptimized`.
6. Environment variables move to `vars` in `wrangler.jsonc`. Secrets stay as `wrangler secret`.
7. Analytics: Cloudflare Web Analytics.
8. `www.dan-dev.me` redirects to `dan-dev.me` with 301, from the cutover (stage 4) onward. The `blog` Worker issues the redirect itself; no zone Redirect Rule is used (see "Infrastructure as Code policy").
9. Start on the Workers Free plan. Move to Paid ($5/month) only when CPU limit errors (`Exceeded CPU`) actually appear in stage 2 or later. The `/og` route (`next/og` with wasm) is the most likely CPU consumer, so it is measured first. Both the script size limit (64 MiB before compression on Free and Paid) and the 10 ms CPU limit on Free come from https://developers.cloudflare.com/workers/platform/limits/ (updated 2026-11-19, as reported on 2026-11-23).
10. Deploys follow branches: a merge to `main` deploys prod (`blog`) by CI with no approval gate, as `session-authority` does today; a merge to `develop` deploys dev (`blog-dev`) by CI. This is a hobby project, so a failed deploy is fixed with `wrangler rollback` rather than prevented by a gate.
11. PR previews (stage 3) are wanted. They are built from `blog-dev` (`wrangler versions upload --env dev`), so they use `session-authority-dev` and D1 `accounts-dev` and cannot touch production data.
12. Login works on dev (`blog-dev`) but not on PR previews or on the `workers.dev` hostname of the prod `blog`. Dev uses the same Yahoo! ID application as production, and the owner registers one extra callback, `https://blog-dev.fujidan8464.workers.dev/api/auth/callback`, with Yahoo! (phone number verification is needed, so it is done once). Dev login needs `session-authority-dev` deployed and the `blog-dev` Secrets `YAHOO_CLIENT_ID` and `YAHOO_CLIENT_SECRET`. PR previews (`pr-<n>-blog-dev...`) cannot log in: the callback is fixed to the `blog-dev` host and the login cookies are host-only, so the login would not complete on a preview host. The prod `blog` on `workers.dev` does not log in either, because its callback is the `www` one. The first full login test of the prod Worker is on production right after the stage 4 cutover, with a route removal as the rollback.
13. Cloudflare Access uses one-time PIN to the owner's email as the identity provider. Whether Zero Trust is already enabled on the account is **Not verified** and is checked at the start of stage 2.

### Migration plan

Each stage is independently reversible until stage 6. Stage N+1 does not start until stage N meets its exit criteria. This is a hobby project and a failed step is acceptable, so there are no soak periods: the next stage starts as soon as the checks pass.

| # | Stage | What happens | Exit criteria | Rollback |
| --- | --- | --- | --- | --- |
| 0 | Next 16 on Vercel (prerequisite) | PR #33 merged and running on Vercel. | Production on Next 16 / React 19; login, post pages and OG image (`/og`) work. No waiting period. | Vercel Instant Rollback to the previous deployment (seconds). |
| 1 | vinext compatibility | Run `vinext check` on the Next 16 code and fix or accept each reported item (see "vinext check result"). Add `apps/blog/wrangler.jsonc`, vinext config, `vars`. Remove `@vercel/analytics` and `@vercel/speed-insights`. Set images to `unoptimized`. Add the `www` redirect (see "`www` redirect in the Worker"). | `vinext build` succeeds. A request to `wrangler dev` with `Host: www.dan-dev.me` returns 301 to `https://dan-dev.me` with the same path and query; requests with any other host are not redirected. `wrangler dev` renders every route that does not need a login (post pages, index, `/og`, RSS/sitemap if present) and the output matches the Vercel build. `GET /api/auth/login` reaches the handler and returns a redirect to the Yahoo! ID authorization endpoint with the configured `YAHOO_REDIRECT_URI`; the login is **not** completed here, because no callback URL is registered for local hosts (the code uses the configured `YAHOO_REDIRECT_URI`). Login on `blog-dev` is tested in stage 2. Completing a login is verified on production in stage 4. No change to production. | Nothing deployed yet; revert the PR. |
| 2 | Worker on `workers.dev` with Access | Deploy the dev Worker (`blog-dev`) and the prod Worker (`blog`) on `workers.dev` (both Workers are already deployed; the Service Binding is added to them in Phase B). Apply Access as follows (see "Where Access applies"): `blog-dev` is protected at Worker level (all traffic); `blog` is protected only on its `workers.dev` hostname (hostname-based application) and on its preview URLs (`preview_worker` destination). Do **not** apply Worker-level "all traffic" Access to `blog`, and do not enable account-level "Protect all Workers" with all traffic. Register prod secrets. Enable Web Analytics. | Every page returns the same HTML as Vercel (spot-check list in the PR). The call from the Worker to `session-authority` over the Service Binding (RPC, `Sessions` / `Accounts` entrypoints, caller `blog`) works. No HMAC and no `SESSION_AUTHORITY_ORIGIN` are used. This needs Phase A of the Service Binding document (RPC entrypoints) deployed to **both** `session-authority` (prod, for `blog`) and `session-authority-dev` (for `blog-dev` and previews, which call it over the binding); Phase B (the blog using the binding) is the blog-side change that makes this criterion pass. CPU time per request is measured (Workers observability) and is below the Free limit. The Web Analytics beacon appears (or the manual snippet is added). Unauthenticated requests to the `blog` and `blog-dev` `workers.dev` hostnames and to a preview URL are blocked by Access. Login is tested on `blog-dev` only (callback `https://blog-dev.fujidan8464.workers.dev/api/auth/callback`, registered by the owner; needs `session-authority-dev` and the `blog-dev` Secrets `YAHOO_CLIENT_ID` and `YAHOO_CLIENT_SECRET`). It is not tested on the prod `blog` `workers.dev` hostname (its callback is the `www` one) or on preview URLs. | `wrangler rollback` for a bad version; or disable the `workers.dev` route. Production traffic is untouched. |
| 3 | PR previews | GitHub Actions workflow runs `wrangler versions upload` per PR and comments the Version URL. | A test PR gets a working, Access-protected preview URL; unauthenticated requests are blocked. | Delete the workflow. |
| 4 | Cutover by route | **Prerequisite: Phases A and B of the Service Binding document are merged** (`session-authority` exposes the `Sessions` / `Accounts` RPC entrypoints, and the blog calls them over the binding), so the prod Worker needs no HMAC secret. Add the routes `dan-dev.me/*` and `www.dan-dev.me/*` to the prod `blog` Worker in `apps/blog/wrangler.jsonc`. DNS is unchanged (the Vercel apex `A` record and `www` `CNAME` stay, still proxied), so all traffic for both hostnames reaches the Worker and none reaches Vercel. Confirmed before the cutover (2026-11-30): the prod Worker `blog` on `workers.dev` (behind Access) renders the same pages, RSS, sitemap, robots.txt and OG images as Vercel; Yahoo! ID login works on `blog-dev` through the Service Binding; both hostnames are already proxied by Cloudflare; the CI API token has Workers Routes Write on all zones. `routes` is inherited by `env.dev`, so `env.dev` sets `"routes": []` (checked in the flattened `dist/server/wrangler.json`: prod has the two routes, `blog-dev` has none). The Worker serves the apex and answers `www` with a 301 to the apex. | `www.dan-dev.me/any/path?q=1` returns 301 to `https://dan-dev.me/any/path?q=1`. No obvious 5xx or `Exceeded CPU` errors right after the cutover (otherwise roll back, or go Paid for CPU errors). The owner completes a Yahoo! ID login on `https://dan-dev.me` right after the routes are added (the first full login test of the Worker; roll back if it fails). No waiting period: stage 5 can follow as soon as these checks pass. **Access does not apply to the public hostname**: from a logged-out client (a private window, and `curl -sI https://dan-dev.me/` with no cookies) the response is the site itself (HTTP 200, no redirect to `*.cloudflareaccess.com`), `curl -sI https://www.dan-dev.me/` returns the 301 to the apex (not an Access redirect), and the Zero Trust application list contains no Worker-level (`worker` / `all_workers`) application covering `blog` and no `dan-dev.me` hostname application. The same check is repeated after stage 5. Vercel is still deployed and idle. | Remove both routes (dashboard/API for speed). Traffic for both hostnames returns to Vercel in tens of seconds. Whether `wrangler deploy` deletes routes that were removed from the config is **Not verified** (test it once in stage 2 or 3 on `blog-dev`); reconcile the config afterwards. |
| 5 | Custom Domains | Replace both routes with Custom Domains on `dan-dev.me` and `www.dan-dev.me` (`"custom_domain": true` in `apps/blog/wrangler.jsonc`; `env.dev` keeps `"routes": []`). The owner deletes the Vercel apex `A` record and `www` `CNAME` in the dashboard (`www` first), then merges to `main`; the CI deploy creates the Custom Domains, their DNS records and certificates. Expect the sites to be down from the record deletion until that deploy finishes (minutes; accepted, hobby site); no other push to `main` until that deploy finishes, because `deploy-blog.yml` cancels in-progress runs. The `www` redirect stays in the Worker. Step-by-step procedure: the PR description of the stage 5 PR. | `dan-dev.me` and `www.dan-dev.me` are served as Custom Domains; the `www` 301 still works (path and query kept); login works; the logged-out Access check from stage 4 passes again; no 5xx in observability. | In this order: delete both Custom Domains in the dashboard (a Custom Domain blocks creating a Vercel `A`/`CNAME` on the same hostname; confirm the auto-created records are gone), re-create the Vercel `A` (apex) and `CNAME` (`www`) proxied, then merge a revert PR restoring the stage 4 routes. Until the revert merges, `main` still declares the Custom Domains, so no push touching `apps/blog` in that window (the deploy would re-attach them). The same order fixes a half-done state; a failed deploy leaves the sites down until fixed or rolled back this way. Vercel project must still exist, so it is not deleted in this stage. |
| 6 | Remove Vercel | Once stage 5 works: remove the domains from the Vercel project, then delete the project. | Vercel logs show no new traffic after stage 5. | None after deletion. This is the only irreversible step; it is a separate, explicit decision. |

Notes on stage 5, from the official documentation (read 2026-12-13):

- A Custom Domain cannot be created on a hostname that already has a `CNAME` record ("You cannot create a Custom Domain on a hostname with an existing CNAME DNS record"). The `www` `CNAME` must be deleted first. The docs name only `CNAME`; the Vercel migration guide says the Custom Domain "replaces the existing Vercel DNS record for that hostname". Whether the apex `A` record may stay: **Not verified** (neither page says). The procedure deletes both records, accepting the gap.
- Whether the CI token needs a DNS permission to create the Custom Domain's DNS records: **Not verified**. The Custom Domains page says Cloudflare creates the DNS records and certificates on the user's behalf but lists no token permission. The procedure adds both `DNS Write` and `SSL and Certificates Write` (the docs say a Custom Domain also generates a certificate), scoped to the `dan-dev.me` zone, before merging; once the deploy passes, the permission that was not needed is removed.
- A route and a Custom Domain on the same hostname: routes take precedence ("Routes can `fetch()` Custom Domains and take precedence if configured on the same hostname", Routes page, last updated 2026-10-18). Whether the deploy fails in that case: **Not verified**. This PR replaces the routes with the Custom Domains in the config, so the case should not arise from the config; a route left over in the dashboard would keep winning.
- Whether `wrangler deploy` deletes routes or Custom Domains that were removed from the config: **Not verified** (same open point as the stage 4 rollback row). Check the Worker's Domains & Routes in the dashboard after the deploy, and remove leftover `dan-dev.me/*` routes by hand.
- A Worker on a Custom Domain only receives requests for the exact hostname, so `www.dan-dev.me` needs its own Custom Domain for the Worker to keep issuing the redirect.
- Sources: https://developers.cloudflare.com/workers/configuration/routing/custom-domains/ (last updated 2026-11-12), https://developers.cloudflare.com/workers/configuration/routing/routes/ (2026-10-18), https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/ (all read 2026-12-13).

### `www` redirect in the Worker

The redirect is application code in `apps/blog`, not a zone Redirect Rule. When the request host is `www.dan-dev.me`, the Worker returns 301 with `Location: https://dan-dev.me` + the original path and query. It lives in `apps/blog/proxy.ts` (Next.js 16's name for middleware, supported by vinext), for example:

```ts
if (request.nextUrl.hostname === "www.dan-dev.me") {
  const url = request.nextUrl.clone();
  url.hostname = "dan-dev.me";
  return NextResponse.redirect(url, 301);
}
```

Verified in stage 1 with `wrangler dev` on the built Worker: `Host: www.dan-dev.me` returns 301 to the apex with path and query kept.

Why the Worker and not a Redirect Rule:

- Everything that decides where `dan-dev.me` and `www` traffic goes lives in `apps/blog/wrangler.jsonc` and the app code, so one tool and one PR cover it. A Redirect Rule is a zone resource that `wrangler.jsonc` cannot manage, and keeping it in code would need Terraform only for this rule.
- Rollback in stage 4 is one action (remove the routes). A separate Redirect Rule would have to be removed too, and a rule kept in Terraform would come back on the next `apply` if the code were not updated after an emergency removal.
- The redirect can be tested with `wrangler dev` and unit tests before production.
- Cost: `www` requests count as Worker invocations and use a negligible amount of CPU. Traffic to `www` is small.

### vinext check result

Run on 2026-11-29 with `vinext@1.4.7` on `main` after PR #33 (Next 16.4.6): **97% compatible, 15 supported, 1 partial, 0 issues.** The only partial item is `images` (no resizing without an optimizer), which matches decision 5 (`unoptimized`).

Findings from setting up stage 1 that the check did not report:

- `app/blog/utils.ts` read the MDX posts with `fs` at request time. Workers have no real filesystem, so `scripts/generate-posts.mjs` now bundles the posts into `app/blog/posts.generated.ts` (gitignored) before every `dev`/`build`, for both Next.js and vinext.
- Workers also forbid code generation from strings (`eval` / `new Function`), which `next-mdx-remote-client` used to compile and run MDX per request (every `/blog/<slug>` failed on `blog-dev`; `vite dev` allows it, so it was missed). `generate-posts.mjs` now also compiles each post with `@mdx-js/mdx` into `app/blog/post-bodies.generated/` (gitignored); `CustomMDX` renders the precompiled component by slug. Verify with `build:vinext` + `wrangler dev --config dist/server/wrangler.json`, not `vite dev`.
- vinext's default Cloudflare setup is now the `cf` CLI with `cloudflare.config.ts`; Wrangler is its "legacy" path. This project keeps Wrangler (`vinext init --legacy-wrangler-cloudflare-init`) so that `wrangler.jsonc`, `wrangler versions upload --preview-alias` and the `AGENTS.md` dry-run rule stay as designed. The build writes the deployable config to `apps/blog/dist/server/wrangler.json`; the Wrangler environment is chosen at build time with `CLOUDFLARE_ENV` (`dev` for `blog-dev`, empty for prod).
- `@cloudflare/vite-plugin@1` needs `wrangler@^4.168.0`, so `apps/blog` pins a newer Wrangler than the workspace root.
- `compatibility_flags` are `nodejs_compat` (populates `process.env` from vars and secrets) and `global_fetch_strictly_public`. The Worker reaches `session-authority` through a Service Binding, not by fetching its `workers.dev` URL.
- Next.js 16 middleware is `proxy.ts`; vinext supports it, so the `www` redirect lives in `apps/blog/proxy.ts`.
- The account has only the prod `session-authority` Worker; `session-authority-dev` is not deployed, so `blog-dev` and previews cannot call it until it is.

### Operations that touch production

"Who" is always a human. No automated agent (including AI workers) runs these.

| # | Operation | Stage | Who | When | Reversible by |
| --- | --- | --- | --- | --- | --- |
| P1 | Merge PR #33 (Vercel deploy of Next 16) | 0 | Owner | Before everything | Vercel Instant Rollback |
| P2 | Create the prod Worker `blog` and first deploy (`workers.dev` hostname behind hostname-based Access; no Worker-level all-traffic Access) | 2 | Owner or CI after owner-approved merge | Stage 2 | Delete Worker / disable route |
| P3 | `wrangler secret put` for prod `blog` (values copied from Vercel; `YAHOO_CLIENT_SECRET` and the other non-session-authority values. The HMAC client ID/secret for `next-web` (`SESSION_AUTHORITY_CLIENT_ID` / `SESSION_AUTHORITY_CLIENT_SECRET`) are **not** registered: the blog calls `session-authority` over a Service Binding) | 2 | Owner only | Stage 2 | `wrangler secret delete` / re-put |
| P4 | Enable Zero Trust (if not yet enabled) and create the Access applications/policies | 2 | Owner (dashboard, once; settings recorded in "Where Access applies") | Stage 2 | Remove application |
| P5 | Enable Web Analytics for the zone | 2 | Owner | Stage 2 | Disable in dashboard |
| P6 | Add routes `dan-dev.me/*` and `www.dan-dev.me/*` to `blog` | 4 | Owner | Stage 4 | Remove routes |
| P7 | Delete apex `A` record and `www` `CNAME`; add Custom Domains for `dan-dev.me` and `www.dan-dev.me` | 5 | Owner | Stage 5 | Re-create the records, remove the Custom Domains |
| P8 | Remove domains from the Vercel project; delete the project | 6 | Owner | After stage 5 works | Domains: re-add. Project: not reversible |
| P9 | Normal prod deploys of `blog` after stage 5 | 5+ | CI on merge to `main` (decision 10) | Per merge | `wrangler rollback` |

The Yahoo! ID callback registered with Yahoo! (and used by Vercel today) is `https://www.dan-dev.me/api/auth/callback`, on the `www` host. Vercel redirects the apex to `www` with 307, so `www` is the real production host today. Changing the registration needs phone number verification, so it is not changed: `YAHOO_REDIRECT_URI` in `apps/blog/wrangler.jsonc` stays on `www` (prod and `env.dev`). After the cutover the flow is expected to be (to be verified on production in stage 4):

1. Login starts on `dan-dev.me`; `/api/auth/login` sets the state, nonce and code verifier cookies on the apex (host-only, `path=/api/auth`).
2. Yahoo! redirects to `www.dan-dev.me/api/auth/callback?code=...&state=...`.
3. `proxy.ts` answers with 301 to `https://dan-dev.me/api/auth/callback` with the same query.
4. The callback completes on `dan-dev.me`, where the cookies are sent. The token exchange uses `YAHOO_REDIRECT_URI` from `vars` (the `www` value), which matches the authorization request. The session cookie is set on the apex.

The callback code does not compare the request host with `YAHOO_REDIRECT_URI`, so this flow needs no code change.

### Infrastructure as Code policy

#### Short answer to "is `wrangler.jsonc` Infrastructure as Code?"

Partly. `wrangler.jsonc` is declarative configuration that is **scoped to one Worker project**. It is not a general tool for the whole Cloudflare account or zone. Terraform (Cloudflare provider) covers account- and zone-level resources, and can also manage Workers.

What `wrangler.jsonc` can and cannot manage (all verified 2026-11-24, https://developers.cloudflare.com/workers/wrangler/configuration/):

| Can | Cannot (or not as config) |
| --- | --- |
| Worker settings: name, `main`, `compatibility_date`, `vars`, `observability`, `workers_dev`, `preview_urls` | Secrets (set with `wrangler secret`; they are not in the file) |
| Bindings (D1, R2, KV, Durable Objects, Service Bindings) and DO migrations | DNS records, Redirect Rules, other zone rules |
| `routes`, including Custom Domains (`"custom_domain": true`; creates the DNS record and certificate) and zone routes | Access applications and policies (set via dashboard / API / Terraform; the Worker Access docs describe dashboard and API only) |
| `env.<name>` blocks (non-inheritable keys such as bindings and `vars` must be repeated per environment) | Web Analytics sites (dashboard; Terraform support **Not verified**) |
| Automatic creation of KV, R2 and D1 when a binding has no ID (open beta, resource IDs written back to the file) | |

Consequences for this repository:

- Do **not** use automatic resource provisioning for prod. The repository rule in `AGENTS.md` is that real database IDs live in the config and are kept in sync between files; auto-provisioning conflicts with that.
- A Custom Domain declared in `wrangler.jsonc` means a `wrangler deploy` changes DNS. That is acceptable for the app hostnames (`dan-dev.me`, `www.dan-dev.me`), and those DNS records are then owned by Wrangler only; nobody edits them in the dashboard except for an emergency rollback.

#### Options compared

| Option | Covers | Pros | Cons |
| --- | --- | --- | --- |
| A. `wrangler.jsonc` only, everything else by hand in the dashboard | Worker-scoped items, plus the `www` redirect (it is app code, see "`www` redirect in the Worker") | No new tool, no state, no extra token. Cutover and rollback are both in `wrangler.jsonc` | Access applications and Web Analytics are dashboard settings, invisible to review and to AI |
| B. `wrangler.jsonc` + Terraform (Cloudflare provider) for zone/account resources | Everything in this document | Plan/apply shows diffs before change; state is reviewable; documented R2 remote backend; official `cloudflare_ruleset`, DNS, Access resources | A second tool, a state file, and token management |
| C. Terraform for Workers too (`cloudflare_workers_script` / `cloudflare_worker_version`) | Everything | One tool | Needs a separate bundling/build step (the docs say the Terraform examples do not bundle; Wrangler/esbuild does); loses `wrangler dev`, local bindings and Vite integration. Not a good fit for vinext |
| D. Pulumi (or other IaC) instead of Terraform | Same as B | TypeScript, matches the repository language | Cloudflare's own docs and examples are Terraform-first; Pulumi's provider is a bridge to the Terraform provider (**Not verified** for the current version). Gain is small for about ten resources |
| E. `cf` CLI with `cloudflare.config.ts` (newer Cloudflare tool; `cf migrate` converts a Wrangler project) | Worker-scoped | Typed config | New; it replaces Wrangler for dev/build/deploy, and maturity with vinext is **Not verified**. Not recommended now |

Sources (verified 2026-11-24): https://developers.cloudflare.com/workers/platform/infrastructure-as-code/ , https://developers.cloudflare.com/terraform/ , https://developers.cloudflare.com/cf/ , https://developers.cloudflare.com/workers/wrangler/configuration/ .

#### Recommendation: option A

With the `www` redirect in the Worker, Terraform would manage only the Access applications and the existing `blog-images` DNS record. Access is set up once and rarely changes, and `blog-images` is not touched by this migration. That is not enough to justify a second tool, a state bucket, provider-version management and a separate token. Terraform can be introduced later if zone or account resources grow.

- **Wrangler owns**: Worker code (including the `www` redirect), `vars`, bindings, DO migrations, the `routes` of the app Workers (stage 4 routes and stage 5 Custom Domains, including their DNS records), `preview_urls` and `workers_dev`. Secrets are set with `wrangler secret` only.
- **Dashboard (manual, documented)**: Access applications and policies (recorded in "Where Access applies"), Web Analytics, and the existing DNS records that are not created by a Custom Domain (`blog-images`). Any change to these is recorded in this document or a follow-up document in the same PR that motivates it.
- **D1 databases and migrations** stay as they are: `db/wrangler.jsonc` and `db/migrations/`, kept in sync with `apps/session-authority/wrangler.jsonc` per `AGENTS.md`.
- **API tokens** (account-owned tokens, not the Global API key; least privilege):
  - CI deploy token: Workers edit for the specific Workers, plus "Workers Routes Write" on the `dan-dev.me` zone (verified, https://developers.cloudflare.com/workers/authorization/). Custom Domains in stage 5 also create DNS records; whether that needs an extra DNS permission on the token is **Not verified** (the docs list none), so the stage 5 procedure adds `DNS Write` and `SSL and Certificates Write` on the zone before merging and drops whichever the deploy did not need. Stored as GitHub secrets (the existing deploy workflow already uses `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`). The preview workflow uses a separate token restricted to version upload if the permission model allows it (**Not verified**).
- **Who runs what**:
  - `wrangler deploy` to prod: CI on merge to `main`, or the owner. `wrangler deploy` without `--env` is never run by a worker (existing `AGENTS.md` rule); `--dry-run` is the only allowed deploy form.
  - Dashboard changes (Access, Web Analytics, DNS during rollback): the owner only.
- **What AI workers may do**: edit `wrangler.jsonc`, app code and workflows; run unit tests and `wrangler deploy --dry-run` for affected environments; open PRs. **They may not** run `wrangler deploy`/`secret`/`rollback` against prod, change DNS or Access by any API, or read secret values.
- **Drift**: the dashboard stays available for emergencies (for example removing the routes during rollback). Any manual change to a Wrangler-owned resource is followed by a PR that makes `wrangler.jsonc` match.

### Environment configuration

| | prod | dev | PR preview |
| --- | --- | --- | --- |
| Worker name | `blog` | `blog-dev` | Version of `blog-dev` (decision 11) |
| How deployed | CI on merge to `main` (no approval gate) | CI on merge to `develop` | `wrangler versions upload --env dev --preview-alias pr-<n>` per PR (verified command and flag, https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/ ) |
| Domain | `dan-dev.me` and `www.dan-dev.me` (routes in stage 4, Custom Domains in stage 5); the Worker redirects `www` to the apex with 301 | `blog-dev.<account-subdomain>.workers.dev` | `pr-<n>-blog-dev.<account-subdomain>.workers.dev` |
| `session-authority` target | Worker `session-authority` (`--env prod`) with D1 `accounts-prod-db` | Worker `session-authority-dev` with D1 `accounts-dev` | Same as dev (follows from using the `blog-dev` Worker) |
| `session-authority` call path | Service Binding to Worker `session-authority` (`env.prod`), props `caller: blog`. `SESSION_AUTHORITY_ORIGIN` is not set (it stays on Vercel only) | Service Binding to `session-authority-dev` | Same as dev |
| Images | `blog-images.dan-dev.me` (R2), `unoptimized` | Same host | Same host |
| Cloudflare Access | No on `dan-dev.me` and `www`. Yes on `blog.<account-subdomain>.workers.dev` (hostname-based) and on `blog` preview URLs (`preview_worker`) | Yes, owner only, Worker level (all traffic) | Yes, owner only (preview URLs, shared preview policy) |
| Yahoo! ID login | Yes (callback `https://www.dan-dev.me/api/auth/callback`, registered with Yahoo!; the Worker redirects it to the apex and the login completes there, see "Operations that touch production"); first verified in stage 4 | Yes, on `blog-dev` only (callback `https://blog-dev.fujidan8464.workers.dev/api/auth/callback`, same Yahoo! application, registered by the owner; needs `session-authority-dev` and the `blog-dev` Secrets `YAHOO_CLIENT_ID` / `YAHOO_CLIENT_SECRET`) | Not supported (callback fixed to the `blog-dev` host, host-only login cookies) |
| Web Analytics | Yes | No | No |
| Stage 2+ secrets | `wrangler secret` on `blog` | `wrangler secret --env dev` | Inherited from `blog-dev` |

Facts behind this table (verified 2026-11-24):

- Version URLs run an uploaded version with the resources configured for that version; they do not create isolated resources, and when enabled they are public until Access is applied (https://developers.cloudflare.com/workers/previews/compare-workflows/ , https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/). This is why PR previews are built from the dev Worker: a preview built from `blog` would use production bindings and secrets.
- Access can protect one Worker (all its routes, Custom Domains, `workers.dev` and previews), all preview URLs, or a hostname; preview URLs share one account-level policy (https://developers.cloudflare.com/workers/configuration/cloudflare-access/ , https://developers.cloudflare.com/changelog/post/2025-12-03-reusable-access-policies/). Validating the `Cf-Access-Jwt-Assertion` header in the Worker (or using `ctx.access`) is recommended by the docs for full protection.
- Preview URL settings are controlled by `preview_urls` and `workers_dev` in `wrangler.jsonc`.
- Web Analytics for proxied hostnames can be enabled from the dashboard with automatic injection; injection does not work if `Cache-Control` contains `no-transform` (https://developers.cloudflare.com/web-analytics/get-started/). Whether automatic injection works when the response comes from a Worker rather than an origin is **Not verified**; stage 2 checks this and falls back to the manual snippet.

### Where Access applies

Access must never cover `dan-dev.me`, because the public site has to stay public after stage 4. The official documentation (verified 2026-11-24, https://developers.cloudflare.com/workers/configuration/cloudflare-access/ ) says:

- Worker-level protection ("Production and preview deployments for one Worker", destination `worker`) "protects the entire Worker regardless of how it is accessed", including its routes, Custom Domains, `workers.dev` hostname and previews. Applied to `blog`, it would also cover the `dan-dev.me/*` route added in stage 4 and hide the public site.
- Hostname-based Access (a self-hosted application whose domain is a hostname or path) "protects only that exact URL", for example a `workers.dev` hostname.
- Preview-only protection exists per Worker (`preview_worker`) and for all Workers (`all_preview_workers`).
- When rules overlap, the most specific wins: hostname/path rule, then Worker-level rule, then account-level rule. Removing a specific rule can expose a broader rule underneath. Account-level "protect all Workers" with all traffic would therefore also cover `blog` unless a Worker-level bypass exists.

Resulting rules:

| Target | Access scope | Reason |
| --- | --- | --- |
| `blog-dev` (all of it) | Worker-level, all traffic (`worker`) | It has no public hostname. |
| `blog` on `workers.dev` | Hostname-based application for `blog.<account-subdomain>.workers.dev` | Owner-only staging access before the cutover, without touching other hostnames. |
| `blog` preview URLs (if enabled) | `preview_worker` (previews only) | Version URLs are public unless protected. |
| `dan-dev.me`, `www.dan-dev.me` | None | Public site. |
| Account level | Do not enable "Protect all Workers" with all traffic (previews only, `all_preview_workers`, is acceptable) | It would be the fallback for `blog` on `dan-dev.me`. |

Stage 4 and stage 5 exit criteria include a logged-out check that the public hostname is not behind Access. The Access applications are created once in the dashboard by the owner; this table is the record of what exists.

## Consequences

### Easier

- One platform, one set of credentials, one dashboard for the app and the backend.
- Preview deployments per PR, protected by Access, without extra hosting.
- Routing for `dan-dev.me` and `www`, including the `www` redirect, is in `apps/blog/wrangler.jsonc` and app code, so it is a reviewable diff that AI workers can propose.
- The cutover moves both hostnames at once with two route additions, and the rollback is removing them. No DNS record changes until stage 5. There is no period where `www` is still served by Vercel.
- One IaC tool (Wrangler); no Terraform state, provider or extra token.

### Harder

- vinext re-implements Next.js APIs. Behavior differences are possible; `vinext check` (97%, see above) and stage 2 comparisons are the safeguards.
- Access applications and Web Analytics are dashboard settings, not code. Changes to them are not reviewed as diffs and must be recorded in this document by hand.
- `www` requests are Worker invocations (small cost) instead of being answered by a zone Redirect Rule.
- PR previews do not log in (the callback is fixed to the `blog-dev` host and the login cookies are host-only), so login changes are verified on `blog-dev` after merge to `develop`, or on prod after merge to `main`. A preview-only OAuth callback would need a second Yahoo! ID application (**Not verified** whether Yahoo allows more than one).
- Free-plan CPU limit (10 ms/request) may force Paid. This is tolerable because it is a $5/month switch, but it is measured in stage 2 and stage 4 rather than assumed.
- Removing Vercel Analytics and Speed Insights loses their historical data and Web Vitals reporting until Web Analytics is confirmed to provide equivalent data.

## Open Questions

None. The questions raised in earlier revisions are now decisions 9 to 13 (preview backend and login, production deploys, Access identity provider, Free plan). Terraform adoption was dropped (see "Infrastructure as Code policy").

The remaining unknowns are the **Not verified** items in this document; each one is tied to the stage that checks it.
