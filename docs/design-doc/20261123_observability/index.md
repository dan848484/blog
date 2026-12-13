# Observability

> **Implementation status (checked 2026-12-13):** Partly implemented. `observability` is enabled in `wrangler.jsonc` of both Workers, and the Vercel analytics packages are gone from `apps/blog`. Whether the rest (Web Analytics, alerts, the logging-level change) was done cannot be confirmed from this repository. Pricing facts date from 2026-11-23.

## Status

proposed

Facts about Cloudflare features were checked against the official documentation on 2026-11-23. Anything that could not be checked is marked "Not verified".

## Context

The blog (dan-dev.me) is moving its frontend from Vercel to Cloudflare Workers (vinext). The backend is `session-authority` (TypeScript Worker + Durable Objects + D1), and a reactions Worker will be added. Infrastructure is unified on Cloudflare.

We want the whole system to be observable, not only to have page-view analytics. The framework is the Four Golden Signals from the Google SRE book: latency, traffic, errors, saturation. If Cloudflare offers something for free (or inside the Workers Paid base), we turn it on.

Constraints:

- This is a personal blog. Nobody is on call. Alerts must be few and must go to email.
- No paid external services.
- Whether the Cloudflare account is on Workers Free or Workers Paid ($5/month) is **not verified**. This document gives costs for both.
- `apps/blog` is being upgraded to Next 16 in parallel. This document changes nothing under `apps/blog/`.

### Pricing change on 2026-12-01

Workers Logs and Workers Traces move to the shared Cloudflare Observability pricing on **2026-12-01**. For Free, Pro and Business accounts nothing is charged before that date.

| | Until 2026-11-30 (Workers Logs) | From 2026-12-01 (Observability) |
| --- | --- | --- |
| Free | 200,000 log events/day, 3-day retention | 0.5 GB ingestion/day, 7-day retention. Ingestion **stops** at the limit and resumes at 00:00 UTC. No charge. |
| Paid | 20 million events/month included, then $0.60 per million. 7-day retention | 50 GB ingestion/cycle and 10 GB-month storage included, then $0.25/GB and $0.10/GB-month |

Logs, traces, Containers logs, R2 Data Access Logs, AI Gateway logs and Issues share one allowance. Sampling (`head_sampling_rate`) lowers both ingestion and storage.

Sources: <https://developers.cloudflare.com/workers/observability/logs/workers-logs/#pricing>, <https://developers.cloudflare.com/observability/pricing/> (2026-11-23).

## Decision

### 1. What to observe

Signals per component. **Must** is the minimum for a personal blog. **Nice** is for when there is spare time.

| Component | Latency | Traffic | Errors | Saturation |
| --- | --- | --- | --- | --- |
| Browser (page experience) | **Must:** Core Web Vitals (LCP, INP, CLS) from real users | **Must:** page views, visitors | Nice: JS errors (Web Analytics does not cover this; Not verified) | n/a |
| blog Worker (vinext, after migration) | Nice: CPU time / wall time per invocation (Workers Logs) | **Must:** requests (Workers metrics) | **Must:** HTTP 5xx rate, counted from the response status code in Workers Logs invocation logs (Query Builder / Custom Dashboards). Invocation statuses (Workers metrics) only catch uncaught exceptions and runtime-limit failures | Nice: CPU-limit and memory-limit errors ("Exceeded CPU Time Limits", "Exceeded Memory" in the error breakdown); on Free, the daily request limit |
| session-authority | Nice: wall time per route (Workers Logs). Traces for the DO and D1 calls | Must: requests (Workers metrics) | **Must:** HTTP 5xx rate from the response status code in Workers Logs. The Worker catches all exceptions in `src/index.ts` and returns a response (500 for unknown errors), so its invocations count as successful and **invocation statuses miss these 500s**. `console.error` is not a reliable error signal either: `src/index.ts` logs every caught error, including expected 4xx rejections, at error level | Nice: CPU-limit errors |
| D1 (`accounts-*`, future reactions DB) | Nice: `queryBatchTimeMs` (SQL time only, see caveat below) | Nice: query count, rows read/written | Nice: errors seen in Worker logs (the D1 metrics do not record queries that fail before SQL starts) | **Must (Free):** daily rows read/written (5 M / 100 k per day) because exceeding them makes queries fail. Nice: storage vs 5 GB |
| Durable Objects (`SESSIONS`, `REPLAY_GUARD`) | Nice: invocation wall time | Nice: requests per namespace | Nice: errors by invocation status (uncaught exceptions inside the DO) | Nice: stored bytes, CPU time |
| reactions Worker (future) | Same as session-authority | Same | Same; also the write-path error rate | Same |
| Custom product events (reaction counts, logins) | n/a | Nice: Analytics Engine | n/a | n/a |

D1 caveat: `queryBatchTimeMs` covers SQL execution only, and requests that fail before SQL starts are not recorded in `d1AnalyticsAdaptiveGroups`. A D1 incident can therefore look quiet in D1 metrics. Error signals must come from the calling Worker. Source: <https://developers.cloudflare.com/d1/observability/metrics-analytics/> (2026-11-23).

### 2. Cloudflare features and cost

| Feature | What it gives | Plan | Cost and limits | Verdict |
| --- | --- | --- | --- | --- |
| Web Analytics | Page views, visitors, real-user performance (Core Web Vitals not itemised on the pages read; Not verified) | All plans | Free. Proxied sites: no site limit; Free plan has 0 rules, so the snippet is injected on all hostnames of the zone | **Do now** |
| Workers metrics (dashboard + GraphQL) | Requests, errors by invocation status (not HTTP status: a Worker that catches an exception and returns 500 still counts as a success), subrequests, CPU time | Free and Paid | Included. D1 metrics are retained for 31 days (D1 page); retention for Workers and Durable Objects metrics is not verified | **Use as is** |
| Workers Logs (`observability`) | Invocation logs and `console.*`, searchable, 7-day retention (3 days on Free until 11-30) | Free and Paid | See the pricing table above. Per-log max 256 KB | **Do now** for session-authority; blog Worker at migration |
| Workers Traces (`observability.traces`) | Automatic spans for fetch, DO, KV, R2 and RPC calls; custom spans | Free and Paid (assumed; the Traces page lists no plan restriction) | Free until 2026-11-30 for Free/Pro/Business; from 12-01 shares the allowance above. Default sampling is 100% | **Next step**, sampled |
| Alerts: Platform Notifications | Built-in alert types (for example usage-based billing, Web Analytics weekly summary) | Types vary by plan | Free to create. Delivery: email on all plans; webhooks on all plans (since 2026-10-02); PagerDuty on Business+ | **Do now** (billing alert, if on Paid) |
| Alerts: Monitors (Beta) | Threshold, anomaly and SLO alerts on SQL API datasets, for example Workers Logs `logs.workersLogs` | Not verified (docs say datasets depend on plan) | No extra charge is stated on the pages read | **Next step**, after logs exist |
| Workers Analytics Engine | Custom time series with unlimited cardinality | Free and Paid | Free: 100,000 data points/day, 10,000 queries/day. Paid: 10 M/month and 1 M/month included. The page (updated 2026-04-23) says billing has not started yet | Later, only for product metrics |
| Tail Workers | Custom processing of logs/errors per invocation | **Paid only** | Billed by CPU time | Skip for now |
| Logpush for Workers Trace Events | Raw logs to an external destination | **Paid only** | 10 M requests/month included, then $0.05 per million | Skip. OTLP export covers external destinations if ever needed |
| OpenTelemetry export | Logs/traces to an OTLP destination; `persist: false` avoids Cloudflare storage | Not verified | Destination cost is outside Cloudflare | Skip (no external service) |

Sources (all read 2026-11-23; the HTTP-status points were read 2026-11-24):

- Workers Logs: <https://developers.cloudflare.com/workers/observability/logs/workers-logs/>
- Workers pricing: <https://developers.cloudflare.com/workers/platform/pricing/>
- Observability pricing: <https://developers.cloudflare.com/observability/pricing/>
- Workers Traces: <https://developers.cloudflare.com/workers/observability/traces/>
- Workers metrics (states invocation statuses differ from HTTP status codes): <https://developers.cloudflare.com/workers/observability/metrics-and-analytics/>
- Custom Dashboards (Workers Observability Logs dataset has a status code dimension): <https://developers.cloudflare.com/analytics/custom-dashboards/>
- Query Builder (example: paths with the most 5XX errors): <https://developers.cloudflare.com/changelog/post/2025-04-09-qb-workers-logs-ga/>
- Durable Objects metrics: <https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/>
- D1 metrics: <https://developers.cloudflare.com/d1/observability/metrics-analytics/>
- D1 pricing: <https://developers.cloudflare.com/d1/platform/pricing/>
- Web Analytics: <https://developers.cloudflare.com/web-analytics/get-started/>, <https://developers.cloudflare.com/web-analytics/limits/>, <https://developers.cloudflare.com/web-analytics/faq/>
- Analytics Engine pricing: <https://developers.cloudflare.com/analytics/analytics-engine/pricing/>
- Tail Workers: <https://developers.cloudflare.com/workers/observability/logs/tail-workers/>
- Logpush: <https://developers.cloudflare.com/workers/observability/logs/logpush/>
- Alerts: <https://developers.cloudflare.com/notifications/>, <https://developers.cloudflare.com/notifications/monitors/>, <https://developers.cloudflare.com/notifications/notification-available/>

### 3. Before and after the migration

**Before (frontend still on Vercel)**

dan-dev.me is already proxied by Cloudflare (`server: cloudflare`, `cf-ray` and `x-vercel-id` appear together in the 2026-11-21 migration report). Per the Web Analytics docs, a proxied hostname can be added from the dashboard with the "automatic setup", which injects the snippet at the Cloudflare edge. No change to `apps/blog` is needed, and the existing `@vercel/analytics` and `@vercel/speed-insights` can stay until the migration.

| Item | Action |
| --- | --- |
| Web Analytics for dan-dev.me | Dashboard operation (steps below) |
| session-authority Workers Logs | `observability` in `wrangler.jsonc` (done in this change; takes effect on the next deploy) |
| Alerts | Dashboard operation (policy below) |
| Compare Vercel Analytics and Cloudflare Web Analytics | Optional. Run both for a while; remove the Vercel ones at migration |

**After (blog on Workers)**

| Item | Action |
| --- | --- |
| blog Worker | Add `observability` to its `wrangler.jsonc`. Choose `head_sampling_rate` by traffic. |
| Web Analytics | Stays. Keep the zone-level automatic setup. Remove `@vercel/analytics` and `@vercel/speed-insights` as part of the migration (this is a code change in `apps/blog`, outside this document's scope) |
| Traces | Turn on for session-authority and blog with `head_sampling_rate` around 0.05 to see blog → session-authority → DO/D1 as one trace |
| reactions Worker | Create it with `observability` enabled from the start. Log one structured event per write (`console.log({ event: "reaction_write", ... })`) |
| Monitors | Create after logs have data (see alert policy) |
| Dashboards | Optional: Custom Dashboards can chart Workers Logs (events by service and level). Not verified beyond the docs page: <https://developers.cloudflare.com/analytics/custom-dashboards/> |

#### Steps the owner performs for Web Analytics (proxied site)

These are dashboard operations. They have not been run by the author of this document.

1. Cloudflare dashboard → **Web Analytics** → **Add a site**.
2. Pick `dan-dev.me` from the hostname drop-down → **Done**. The automatic setup is on by default.
3. Open **Manage site**. Decide whether to choose "Enable, excluding visitor data in the EU" instead (the default injects for EU visitors too).
4. Wait a few minutes, load a page, and check that data appears.
5. Verify the injection: view the page source and look for `static.cloudflareinsights.com/beacon.min.js`. With the automatic setup the beacon reports to `/cdn-cgi/rum` on the blog's own domain.

Known conditions (from the FAQ and Get started pages):

- If the origin sends `Cache-Control: public, no-transform`, Cloudflare cannot modify the HTML and the beacon is not injected. Whether Vercel responses for dan-dev.me carry this header is **not verified**. Check with `curl -sI https://dan-dev.me | grep -i cache-control`.
- The page must be valid HTML.
- If a Content Security Policy is added later, it must allow the beacon script and its reporting endpoint. The blog's current CSP is **not verified**.
- `www.dan-dev.me` is a separate hostname. Add it too if it should be measured.

### 4. Alert policy

Principle: alert only on things that need action, send to email, and keep the list short. Webhooks are available on all plans, but email is enough for one person.

| Condition | Where it comes from | Destination | Status |
| --- | --- | --- | --- |
| Site is down or returning 5xx for several minutes | Not covered by free features read so far (Health Checks are listed as a platform notification, but the plan and cost were **not verified**). Candidate: Monitor on Workers Logs error count after migration | Email | Open question |
| session-authority 5xx count above a small threshold in 15 minutes | Monitor (Beta) on `logs.workersLogs`, filtered to invocation logs (`$cloudflare.$metadata.type = "cf-worker-event"`) with response status code >= 500. The exact field name for the status code is **not verified**; confirm with SQL API dataset discovery before creating the monitor | Email | After logs have data |
| (Only after the logging change in next step 4) session-authority `level = error` count | Monitor on `logs.workersLogs`, `level = error` | Email | Do **not** create this today: it would fire on ordinary 401/403/404 rejections |
| Cost surprise | Platform Notification "Usage Based Billing" and a budget alert (billing page: <https://developers.cloudflare.com/billing/manage/budget-alerts/>, not read in detail) | Email | Do if on Paid |
| D1 daily limit reached (Free) | Cloudflare sends an email when the limit is hit (D1 changelog 2026-09-01). It is after the fact | Email (built in) | Nothing to configure |
| Observability ingestion near the limit | Billable Usage dashboard (described as upcoming in the pricing page) | Manual check | Look monthly |

Not alerting on: 4xx responses and `level = error` logs as they are today (login failures and replay-guard rejections are expected and are currently logged at error level), p99 latency (too little traffic for stable percentiles), and per-request DO/D1 metrics.

### 5. Change included in this PR

`apps/session-authority/wrangler.jsonc` gets a top-level:

```jsonc
"observability": { "enabled": true, "head_sampling_rate": 1 }
```

- `observability` is an inheritable key in Wrangler (checked in `wrangler-dist/cli.js` of the installed 4.61.0), so `--env prod` and `--env stg` get it without repeating it. The dry-run output does not print observability, so this was not confirmed by the dry-run itself.
- Cost: on Workers Free there is no overage because of the caps in the table (200,000 events/day, then 0.5 GB/day from 12-01; ingestion stops, no charge). On Workers Paid the included amounts are 20 M events/month (to 11-30) and 50 GB/cycle (from 12-01). session-authority is called by one blog and one ops tool, so volume is far below either. If traffic grows, lower `head_sampling_rate`.
- Privacy: invocation logs record request metadata including the URL. Current session-authority routes do not take secrets in query strings (the only query handling in `src/auth.ts` is signature canonicalisation), but HMAC headers and cookies are not part of this change. Whether Wrangler 4.61.0 accepts a `redactQueryString` setting is **not verified**.
- Roll-out: the setting takes effect at the next deploy (GitHub Actions deploys on merge to main). Nothing was deployed from this work.

### 6. Next steps

1. Owner: add Web Analytics for `dan-dev.me` (and `www`) from the dashboard (steps above).
2. Owner: confirm whether the account is on Workers Free or Paid. This decides the billing alert and whether Tail Workers and Logpush are even available.
3. After the first deploy, open Workers Logs for `session-authority` and check what a typical day costs against the allowance.
4. Change how session-authority logs (code change, not in this PR). Rule: log at error level only when the response is 5xx; everything that returns 4xx is `console.warn` or not logged. The single `console.error(error)` at the top of the `catch` in `src/index.ts` records every branch today, so it must move into the branches. The branches in `src/index.ts` (read 2026-11-24) are:
   - `SyntaxError` (invalid JSON body) returns 400: warn or no log.
   - `HttpError` with `status` below 500 (`BadRequestError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError` including unknown routes, `MethodNotAllowedError`) returns 4xx: warn or no log.
   - `HttpError` with `status` 500 or above (`InternalServerError`): keep `console.error`.
   - Any other error returns 500: keep `console.error`.
   - Check on `error.status >= 500` instead of the class name, so a future 5xx `HttpError` subclass stays at error level.
   - Separately, `src/handlers/session.handler.ts` logs `console.error` for failed last-login updates and failed session cleanup. These are real failures (the response may still be 2xx), so they stay at error level. They are the only `console.error` calls outside `src/index.ts`.
   After this change a `level = error` monitor reflects real failures only.
5. Create the session-authority 5xx Monitor (status code based) and the email destination.
6. At migration, add `observability` to the blog Worker and the reactions Worker, enable sampled traces, and drop the Vercel analytics packages.
7. Decide whether site-down detection is needed and with what (Health Checks plan and cost need checking).

## Consequences

- Page experience and traffic are visible within minutes of one dashboard operation, with no code change.
- Backend errors become searchable for 3 to 7 days. Longer history needs configurable retention, which Cloudflare says it plans to add (30, 90, 365 days); until then, nothing older than 7 days can be queried.
- Logs and traces will count against one shared allowance from 2026-12-01. Free accounts lose data (ingestion stops) when the daily 0.5 GB is hit; Paid accounts pay for the excess.
- Monitors are Beta. Their behaviour and plan availability may change.
- Golden-signal coverage for D1 depends on the calling Worker's logs, not D1's own metrics.
