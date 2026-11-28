# Migrate the Blog from Vercel to Cloudflare Workers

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
- `session-authority` has the default (dev) environment named `session-authority-dev` with D1 `accounts-dev`, and `env.prod` named `session-authority` with `accounts-prod-db`. `env.stg` still exists in `apps/session-authority/wrangler.jsonc` with a placeholder D1 ID; no stg resources exist.

Related documents:

- Service Binding authentication (replaces HMAC between the blog and `session-authority`): `docs/design-doc/20261124_service_binding_authentication/index.md` (PR #36, written separately; not part of this document).
- Image optimization: PR #32 (separate design doc).
- Observability: PR #34 (separate design doc).

## Decision

### Decisions already made (inputs, not up for debate here)

1. Move `apps/blog` to Cloudflare Workers with **vinext**, after upgrading to Next 16 / React 19 on Vercel.
2. Infrastructure is Cloudflare only. The backend is TypeScript on Workers + Durable Objects + D1 (no Kotlin, no Containers).
3. Only **prod** and **dev** environments. No stg. Keep `session-authority-dev` and D1 `accounts-dev`.
4. PR previews are built by GitHub Actions (`wrangler versions upload`). Previews and dev are visible only to the owner through Cloudflare Access.
5. Images start as `unoptimized`.
6. Environment variables move to `vars` in `wrangler.jsonc`. Secrets stay as `wrangler secret`.
7. Analytics: Cloudflare Web Analytics.
8. `www.dan-dev.me` redirects to `dan-dev.me` with 301, from the cutover (stage 4) onward. The `blog` Worker issues the redirect itself; no zone Redirect Rule is used (see "Infrastructure as Code policy").
9. Start on the Workers Free plan. Move to Paid ($5/month) if the 10 ms CPU limit per request is hit.

### Migration plan

Each stage is independently reversible until stage 6. Stage N+1 does not start until stage N meets its exit criteria. This is a hobby project and a failed step is acceptable, so there are no soak periods: the next stage starts as soon as the checks pass.

| # | Stage | What happens | Exit criteria | Rollback |
| --- | --- | --- | --- | --- |
| 0 | Next 16 on Vercel (prerequisite) | PR #33 merged and running on Vercel. | Production on Next 16 / React 19; login, post pages and OG image (`/og`) work. No waiting period. | Vercel Instant Rollback to the previous deployment (seconds). |
| 1 | vinext compatibility | Run `vinext check` on the Next 16 code and fix or accept each reported item (see "vinext check result"). Add `apps/blog/wrangler.jsonc`, vinext config, `vars`. Remove `@vercel/analytics` and `@vercel/speed-insights`. Set images to `unoptimized`. Add the `www` redirect (see "`www` redirect in the Worker"). | `vinext build` succeeds. A request to `wrangler dev` with `Host: www.dan-dev.me` returns 301 to `https://dan-dev.me` with the same path and query; requests with any other host are not redirected. `wrangler dev` renders every route that does not need a login (post pages, index, `/og`, RSS/sitemap if present) and the output matches the Vercel build. `GET /api/auth/login` reaches the handler and returns a redirect to the Yahoo! ID authorization endpoint with the configured `YAHOO_REDIRECT_URI`; the login is **not** completed here, because no callback URL is registered for local or `workers.dev` hosts (the code uses the configured `YAHOO_REDIRECT_URI`). Completing a login is verified on production in stage 4. No change to production. | Nothing deployed yet; revert the PR. |
| 2 | Worker on `workers.dev` with Access | Deploy the dev Worker (`blog-dev`) and the prod Worker (`blog`) on `workers.dev`. Apply Access as follows (see "Where Access applies"): `blog-dev` is protected at Worker level (all traffic); `blog` is protected only on its `workers.dev` hostname (hostname-based application) and on its preview URLs (`preview_worker` destination). Do **not** apply Worker-level "all traffic" Access to `blog`, and do not enable account-level "Protect all Workers" with all traffic. Register prod secrets. Enable Web Analytics. | Every page returns the same HTML as Vercel (spot-check list in the PR). The HTTPS + HMAC call from the Worker to `session-authority` works (today's mechanism, unchanged; whether a Worker can fetch another Worker's `workers.dev` URL in the same account is **Not verified**, so this is tested here). CPU time per request is measured (Workers observability) and is below the Free limit. The Web Analytics beacon appears (or the manual snippet is added). Unauthenticated requests to the `blog` and `blog-dev` `workers.dev` hostnames and to a preview URL are blocked by Access. Login is not tested in this stage (no registered callback). | `wrangler rollback` for a bad version; or disable the `workers.dev` route. Production traffic is untouched. |
| 3 | PR previews | GitHub Actions workflow runs `wrangler versions upload` per PR and comments the Version URL. | A test PR gets a working, Access-protected preview URL; unauthenticated requests are blocked. | Delete the workflow. |
| 4 | Cutover by route | Add the routes `dan-dev.me/*` and `www.dan-dev.me/*` to the prod `blog` Worker in `apps/blog/wrangler.jsonc`. DNS is unchanged (the Vercel apex `A` record and `www` `CNAME` stay, still proxied), so all traffic for both hostnames reaches the Worker and none reaches Vercel. The Worker serves the apex and answers `www` with a 301 to the apex. | `www.dan-dev.me/any/path?q=1` returns 301 to `https://dan-dev.me/any/path?q=1`. No obvious 5xx or `Exceeded CPU` errors right after the cutover (otherwise roll back, or go Paid for CPU errors). The owner completes a Yahoo! ID login on `https://dan-dev.me` right after the routes are added (the first full login test of the Worker; roll back if it fails). No waiting period: stage 5 can follow as soon as these checks pass. **Access does not apply to the public hostname**: from a logged-out client (a private window, and `curl -sI https://dan-dev.me/` with no cookies) the response is the site itself (HTTP 200, no redirect to `*.cloudflareaccess.com`), `curl -sI https://www.dan-dev.me/` returns the 301 to the apex (not an Access redirect), and the Zero Trust application list contains no Worker-level (`worker` / `all_workers`) application covering `blog` and no `dan-dev.me` hostname application. The same check is repeated after stage 5. Vercel is still deployed and idle. | Remove both routes (dashboard/API for speed). Traffic for both hostnames returns to Vercel in tens of seconds. Whether `wrangler deploy` deletes routes that were removed from the config is **Not verified** (test it once in stage 2 or 3 on `blog-dev`); reconcile the config afterwards. |
| 5 | Custom Domains | Replace both routes with Custom Domains on `dan-dev.me` and `www.dan-dev.me` (`"custom_domain": true` in `apps/blog/wrangler.jsonc`). Delete the Vercel apex `A` record and `www` `CNAME` in the same maintenance step. The `www` redirect stays in the Worker. | `dan-dev.me` and `www.dan-dev.me` are served as Custom Domains; the `www` 301 still works; the logged-out Access check from stage 4 passes again. | Re-create the Vercel DNS records (`A` for apex, `CNAME` for `www`) and remove the Custom Domains; or re-create the records and the stage 4 routes to return to stage 4. Minutes (records are proxied). Vercel project must still exist, so it is not deleted in this stage. |
| 6 | Remove Vercel | Once stage 5 works: remove the domains from the Vercel project, then delete the project. | Vercel logs show no new traffic after stage 5. | None after deletion. This is the only irreversible step; it is a separate, explicit decision. |

Notes on stage 5, from the official documentation (verified 2026-11-24):

- A Custom Domain cannot be created on a hostname that already has a `CNAME` record. For `www` the Vercel `CNAME` must therefore be deleted first. For the apex there is an `A` record, which is not a `CNAME`; the Vercel migration guide says the Custom Domain replaces the existing Vercel DNS record. Whether the `A` record must be deleted first is **Not verified**; plan to delete both records in the same maintenance step, accepting a short gap per hostname (a route only fires while a proxied DNS record exists), and keep the stage 4 routes in place until the Custom Domains answer.
- A Worker on a Custom Domain only receives requests for the exact hostname, so `www.dan-dev.me` needs its own Custom Domain for the Worker to keep issuing the redirect.
- Sources: https://developers.cloudflare.com/workers/configuration/routing/custom-domains/ , https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/ (verified 2026-11-24).

### `www` redirect in the Worker

The redirect is application code in `apps/blog`, not a zone Redirect Rule. When the request host is `www.dan-dev.me`, the Worker returns 301 with `Location: https://dan-dev.me` + the original path and query. The preferred place is Next.js middleware (`apps/blog/middleware.ts`), for example:

```ts
if (request.nextUrl.hostname === "www.dan-dev.me") {
  const url = request.nextUrl.clone();
  url.hostname = "dan-dev.me";
  return NextResponse.redirect(url, 301);
}
```

Whether vinext runs Next.js middleware for every request on Workers is **Not verified** (`vinext check` has not been run). If it does not, the same check goes in the Worker entry before the request is handed to vinext. Either way, stage 1 tests it.

Why the Worker and not a Redirect Rule:

- Everything that decides where `dan-dev.me` and `www` traffic goes lives in `apps/blog/wrangler.jsonc` and the app code, so one tool and one PR cover it. A Redirect Rule is a zone resource that `wrangler.jsonc` cannot manage, and keeping it in code would need Terraform only for this rule.
- Rollback in stage 4 is one action (remove the routes). A separate Redirect Rule would have to be removed too, and a rule kept in Terraform would come back on the next `apply` if the code were not updated after an emergency removal.
- The redirect can be tested with `wrangler dev` and unit tests before production.
- Cost: `www` requests count as Worker invocations and use a negligible amount of CPU. Traffic to `www` is small.

### vinext check result

**Not run.** The command `npx vinext check` in the Next 16 worktree (`~/.herdr/worktrees/blog/chore-next16-upgrade`) was blocked by the permission classifier in the session that wrote this document, so no result exists. This document does not guess one.

What was checked instead:

- `git status` in the Next 16 worktree was clean before the attempt, and nothing was changed there.
- The `vinext@1.4.6` npm tarball (`latest` dist-tag on 2026-11-24) contains no file-write calls in `dist/check.js` (grep for `writeFile`, `writeFileSync`, `mkdirSync`). That is a source reading, not a run.
- The vinext README describes `vinext check` as a scan for compatibility issues (https://github.com/cloudflare/vinext, 2026-11-24).

To fill this section: run `cd apps/blog && npx vinext check` in a Next 16 checkout, confirm `git status` is clean afterwards, and paste the output here. Stage 1 cannot finish without it. If many items fail, the fallback is OpenNext (`@opennextjs/cloudflare`), which also needs Next 16 (already satisfied).

### Operations that touch production

"Who" is always a human. No automated agent (including AI workers) runs these.

| # | Operation | Stage | Who | When | Reversible by |
| --- | --- | --- | --- | --- | --- |
| P1 | Merge PR #33 (Vercel deploy of Next 16) | 0 | Owner | Before everything | Vercel Instant Rollback |
| P2 | Create the prod Worker `blog` and first deploy (`workers.dev` hostname behind hostname-based Access; no Worker-level all-traffic Access) | 2 | Owner or CI after owner-approved merge | Stage 2 | Delete Worker / disable route |
| P3 | `wrangler secret put` for prod `blog` (values copied from Vercel; includes the HMAC client secret for `next-web` and `YAHOO_CLIENT_SECRET`) | 2 | Owner only | Stage 2 | `wrangler secret delete` / re-put |
| P4 | Enable Zero Trust (if not yet enabled) and create the Access applications/policies | 2 | Owner (dashboard, once; settings recorded in "Where Access applies") | Stage 2 | Remove application |
| P5 | Enable Web Analytics for the zone | 2 | Owner | Stage 2 | Disable in dashboard |
| P6 | Add routes `dan-dev.me/*` and `www.dan-dev.me/*` to `blog` | 4 | Owner | Stage 4 | Remove routes |
| P7 | Delete apex `A` record and `www` `CNAME`; add Custom Domains for `dan-dev.me` and `www.dan-dev.me` | 5 | Owner | Stage 5 | Re-create the records, remove the Custom Domains |
| P8 | Remove domains from the Vercel project; delete the project | 6 | Owner | After stage 5 works | Domains: re-add. Project: not reversible |
| P9 | Normal prod deploys of `blog` after stage 5 | 5+ | CI, gated by a GitHub Environment approval (see Open Questions) | Per release | `wrangler rollback` |

The Yahoo! ID callback (`https://dan-dev.me/api/auth/callback`) does not change, because the production hostname does not change.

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
  - CI deploy token: Workers edit for the specific Workers, plus "Workers Routes Write" on the `dan-dev.me` zone (verified, https://developers.cloudflare.com/workers/authorization/). Custom Domains in stage 5 also create DNS records; whether that needs an extra DNS permission on the token is **Not verified** and is checked before stage 5. Stored as GitHub secrets (the existing deploy workflow already uses `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`). The preview workflow uses a separate token restricted to version upload if the permission model allows it (**Not verified**).
- **Who runs what**:
  - `wrangler deploy` to prod: CI after approval, or the owner. `wrangler deploy` without `--env` is never run by a worker (existing `AGENTS.md` rule); `--dry-run` is the only allowed deploy form.
  - Dashboard changes (Access, Web Analytics, DNS during rollback): the owner only.
- **What AI workers may do**: edit `wrangler.jsonc`, app code and workflows; run unit tests and `wrangler deploy --dry-run` for affected environments; open PRs. **They may not** run `wrangler deploy`/`secret`/`rollback` against prod, change DNS or Access by any API, or read secret values.
- **Drift**: the dashboard stays available for emergencies (for example removing the routes during rollback). Any manual change to a Wrangler-owned resource is followed by a PR that makes `wrangler.jsonc` match.

### Environment configuration

| | prod | dev | PR preview |
| --- | --- | --- | --- |
| Worker name | `blog` | `blog-dev` | Version of `blog-dev` (proposed, see Open Questions) |
| How deployed | CI on push to `main`, approval gate (proposed) | CI on push to `main` | `wrangler versions upload --env dev --preview-alias pr-<n>` per PR (verified command and flag, https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/ ) |
| Domain | `dan-dev.me` and `www.dan-dev.me` (routes in stage 4, Custom Domains in stage 5); the Worker redirects `www` to the apex with 301 | `blog-dev.<account-subdomain>.workers.dev` | `pr-<n>-blog-dev.<account-subdomain>.workers.dev` |
| `session-authority` target | Worker `session-authority` (`--env prod`) with D1 `accounts-prod-db` | Worker `session-authority-dev` with D1 `accounts-dev` | Same as dev (follows from using the `blog-dev` Worker) |
| `SESSION_AUTHORITY_ORIGIN` | Same value as on Vercel today (not visible to this document; **Not verified**) | The `session-authority-dev` URL (**Not verified**) | Same as dev |
| Images | `blog-images.dan-dev.me` (R2), `unoptimized` | Same host | Same host |
| Cloudflare Access | No on `dan-dev.me` and `www`. Yes on `blog.<account-subdomain>.workers.dev` (hostname-based) and on `blog` preview URLs (`preview_worker`) | Yes, owner only, Worker level (all traffic) | Yes, owner only (preview URLs, shared preview policy) |
| Yahoo! ID login | Yes (callback `https://dan-dev.me/api/auth/callback`); first verified in stage 4 | Not supported initially (no registered callback) | Not supported |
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

- vinext re-implements Next.js APIs. Behavior differences are possible; `vinext check` and stage 2 comparisons are the safeguards. The check has not been run yet.
- Access applications and Web Analytics are dashboard settings, not code. Changes to them are not reviewed as diffs and must be recorded in this document by hand.
- `www` requests are Worker invocations (small cost) instead of being answered by a zone Redirect Rule.
- PR previews do not log in (no Yahoo callback registered), so login changes are verified on prod after merge or locally. A preview-only OAuth callback would need a second Yahoo! ID application (**Not verified** whether Yahoo allows more than one).
- Free-plan CPU limit (10 ms/request) may force Paid. This is tolerable because it is a $5/month switch, but it is measured in stage 2 and stage 4 rather than assumed.
- Removing Vercel Analytics and Speed Insights loses their historical data and Web Vitals reporting until Web Analytics is confirmed to provide equivalent data.

## Open Questions

At most five. Each has a recommendation; none blocks stages 0 to 2.

1. **Which backend do PR previews use?**
   - Options: (a) build previews from `blog-dev` so they use `session-authority-dev`; (b) build previews from `blog` (production bindings); (c) use the newer `wrangler preview` (isolated environments per branch).
   - Login on dev and previews is a related decision for the owner: (i) none (default in this document; login is verified on production in stage 4); (ii) register an extra Yahoo! ID callback URL for `blog-dev` (whether Yahoo allows more than one callback or application is **Not verified**). Recommendation: (i).
   - Recommendation: (a). It is the only option that cannot touch production data without new work. (c) is listed in the docs as the recommended preview workflow but its constraints with vinext and Durable Objects were not checked (**Not verified**).
2. **Who deploys production, and when?**
   - Options: (a) CI on every push to `main`, no gate (as `session-authority` does today); (b) CI on push to `main` with a GitHub Environment approval for prod; (c) manual `wrangler deploy` by the owner.
   - Recommendation: (b). `session-authority` deploys without a gate today, but the blog is the public site and the first production deploys are risky; the gate costs one click. Revisit after stage 6.
3. **How is the Access identity provider set up, and is Zero Trust already enabled?**
   - Options: (a) one-time PIN to the owner's email; (b) an existing identity provider (for example Google); (c) Cloudflare account membership only.
   - Recommendation: (a), because it needs no extra integration. Whether the account has Zero Trust enabled and whether the Free plan limits apply to one user is **Not verified**; check in stage 2 before any cutover work depends on it.
4. **When do we move off the Free Workers plan?**
   - Options: (a) only when stage 2 or stage 4 shows CPU limit errors or a p99 above 10 ms; (b) go Paid before stage 4 to avoid the risk; (c) stay Free regardless and optimize.
   - Recommendation: (a), per the decision already taken. Both the script size limit (64 MiB before compression on Free and Paid) and the 10 ms CPU limit on Free come from https://developers.cloudflare.com/workers/platform/limits/ (updated 2026-11-19, as reported on 2026-11-23, not re-fetched today). The `/og` route (`next/og` with wasm) is the most likely CPU consumer, so it is measured first.
