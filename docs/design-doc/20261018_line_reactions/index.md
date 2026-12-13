# Line Reactions

> **Implementation status (checked 2026-12-14):** Not implemented. Rewritten on 2026-12-14 for TypeScript on Cloudflare Workers. Implementation starts after the account service is split out of `session-authority` (see "Prerequisites"). The implementation order is the slice table at the end.

## Status

Proposed. First written on 2026-10-18 (branch `feat/emoji`) for Kotlin / Spring Boot on Cloudflare Containers behind a Next.js blog on Vercel. Rewritten on 2026-12-14 for the current stack. The owner delegated the remaining technical choices (2026-12-14), so every choice below is decided; the alternatives that were not chosen are listed in "Decisions and options not chosen".

Facts marked with a source were checked against the official Cloudflare documentation on 2026-12-14 (list at the end). Anything not confirmed is marked **Not verified**.

## Context

### What changed since the 2026-10-18 version

The first version planned a Kotlin / Spring Boot service on Cloudflare Containers, an HMAC-signed endpoint on `session-authority` for display names (`POST /display-names/batch`), a Next.js blog on Vercel, and GitHub Actions registering block manifests. All of that is gone:

- Infrastructure is Cloudflare only, and the backend is TypeScript on Workers + Durable Objects + D1. No Kotlin, no Containers (issue #9, decisions of 2026-11-23).
- The blog moved to Cloudflare Workers (vinext) on 2026-12-13 and Vercel was deleted ([Cloudflare migration](../20261124_cloudflare_migration/index.md), stage 6 done).
- Services call each other over Service Bindings (Workers RPC) with `props.caller` checked per method; HMAC only remains for `ops-tool` ([Service Binding Authentication](../20261124_service_binding_authentication/index.md), `apps/session-authority/src/rpc.ts`).
- Account behavior is being moved out of `session-authority` into its own Worker. Display names come from that Worker's `Accounts` RPC.
- Budget: about $5/month for the whole blog. Start on Workers Free; move to Paid only if the 10 ms CPU limit is hit.

What carries over from the first version: block identity without identifiers in the MDX body (build-time block keys, server-side alignment, aliases), the reactions D1 owned by the reaction service, display names resolved at read time, and "Deleted user" for deleted accounts.

### Requirements (issue #9) and first-release scope

| Requirement in issue #9 | First release |
| --- | --- |
| React with an emoji on each paragraph | Yes, on paragraphs, headings, list items and images ("Reactable blocks") |
| Custom emoji | **No** (owner decision 2026-12-13). Standard Unicode emoji only. The data model reserves room for it (section 15). |
| Changes applied in real time | **No** (owner decision 2026-12-13). Reactions are loaded when the page opens; your own changes show immediately. A Durable Object design for it is sketched in section 15. |
| Emoji button visible to members and non-members | Yes. Non-members get a sign-in dialog. |
| Multiple emoji per user | Yes. A user can add several different emoji to the same block (up to 5). |

### Constraints

- Article source stays in Git. Reaction data lives in its own D1 database, owned by the reaction service.
- The author never manages identifiers inside the article body.
- A reaction outage must not break article rendering: the article HTML never waits for reactions.
- Within the Workers Free plan limits (10 ms CPU per invocation, 100,000 requests/day, D1 5 million rows read and 100,000 rows written per day) [S1][S2].
- Follow the repository backend conventions (`apps/<service>` per Worker, feature folders with `<x>.ts` / `<x>.service.ts` / `<x>.repo.ts`, RPC between services, type-only contracts in `packages/contracts`, expected failures returned as `{ ok: false, error: { code } }`, raw SQL, no ORM, migrations in the service folder, tests through the entrypoint against local D1).
- Production operations (creating D1 databases, applying migrations to production) are done by the owner.

### Prerequisites (account split)

This design assumes the account split (designed separately, branch `slice/account-split/01-design-doc`) has delivered:

1. **An account Worker with an `Accounts` RPC entrypoint**, deployed for dev and prod. This document calls the Workers `account-dev` and `account`; the real names come from the account split design.
2. **`packages/contracts`** with the type-only subpath `@blog/contracts/account`.
3. **The method in section 9** (`getAccountSummaries`) on `Accounts`, with `reactions` in its caller allow-list. If the account split does not include it, slice R0 below adds it.

`session-authority` keeps sessions. The blog keeps calling `Sessions.validate` to find who is signed in.

## Decision

### 1. Architecture

```text
Browser ── blog Worker (vinext; article HTML; same-origin API routes /api/reactions/...)
              │  Service Bindings (Workers RPC), props.caller = "blog"
              ├── session-authority  entrypoint Sessions  → who is signed in (validate)
              └── reactions Worker   entrypoint Reactions → reactions D1
                        │  Service Binding (Workers RPC), props.caller = "reactions"
                        └── account Worker  entrypoint Accounts → display names and account state
```

- **The reaction service is a separate Worker, `apps/reactions`** (`reactions-dev` for dev, `reactions` for prod). It owns the `reactions` D1 database. Nothing else reads or writes that database.
- **The browser only talks to the blog's same-origin API routes.** The blog reads the `session_id` cookie, validates it with `Sessions.validate`, and calls the `Reactions` entrypoint with the resolved account ID. The reaction Worker has no public URL (`workers_dev: false`, `preview_urls: false`, its `fetch` handler returns 404).
- **The reaction Worker trusts the account ID only because the caller is the blog** (`props.caller === "blog"`, checked per method as in `apps/session-authority/src/rpc.ts`). The account ID never comes from the browser.
- **No Durable Objects in the first release** (section 11).

Why the blog routes and not the browser calling the reaction Worker directly: the blog already owns the session cookie and its validation, the browser stays on one origin (no CORS, no second cookie domain), and the reaction Worker keeps no public surface. The cost is one blog Worker invocation per reaction request, which is the same number of billed requests as a public reaction Worker would have [S3].

### 2. Service layout

```text
apps/reactions/
├── package.json              # name: "reactions"
├── wrangler.jsonc            # top level = dev (reactions-dev); env.prod = reactions
├── worker-configuration.d.ts # generated by `wrangler types`, committed, not edited by hand
├── tsconfig.json
├── vitest.config.ts          # applies migrations/ to the test D1; binds a fake Accounts Worker
├── migrations/
│   └── 0001_create_reaction_tables.sql
├── src/
│   ├── index.ts              # Reactions extends WorkerEntrypoint; builds deps per call; default fetch → 404
│   ├── blocks/               # block manifests and their alignment
│   │   ├── blocks.ts         # pure: alignManifest(), BlockKind
│   │   ├── blocks.service.ts # registerManifest(deps, ...)
│   │   └── blocks.repo.ts    # SQL for article_manifests, reactable_blocks, block_keys
│   └── reactions/
│       ├── reactions.ts      # pure: isValidEmoji(), groupReactions(), canReact()
│       ├── reactions.service.ts
│       └── reactions.repo.ts
└── test/
    ├── apply-migrations.ts
    ├── fake-account-worker.ts  # satisfies the Accounts contract
    └── *.test.ts

packages/contracts/src/reactions.ts   # ReactionsRpc and DTO types (types only)
```

The Wrangler layout follows `session-authority`: the top level is the dev Worker and production needs an explicit `--env prod`, so a deploy without `--env` can never hit production. (The blog uses the opposite layout; the reaction Worker follows the backend Worker it resembles.)

### 3. Identifiers

| Identifier | Source | Notes |
| --- | --- | --- |
| `article_id` | New `id` field in each post's frontmatter (UUID v4) | Written once, never changed. Slugs can be renamed. The blog build fails if a post has no `id` or two posts share one. The five existing posts get an `id` in slice B1. |
| `account_id` | The account's public ID (today `users.public_id`, the `userId` returned by `Sessions.validate`) | Internal integer IDs never leave the account service. |
| `block_key` | Computed at build time from block content | Rendered as `data-block-key`. Sent by the browser on writes. |
| `block_id` | Assigned by the reaction Worker (UUID) | Stable identity of a block across edits. Reactions reference `block_id`. Never sent to the browser. |

### 4. Reactable blocks and their identity

The reactable unit is a semantic MDX block:

- paragraphs (not inside a list item),
- headings,
- list items (each item is a block; a nested list's items are their own blocks, and the parent's content excludes them),
- `<Image>` (`BlogImage`) and `<Carousel>` (`BlogImageCarousel`).

Code blocks, tables, block quotes and other components are not reactable in the first release.

**Build time (blog).** `apps/blog/scripts/generate-posts.mjs` already compiles each post with `@mdx-js/mdx`. A remark plugin passed to `compile()` walks the tree and, for each reactable block, computes

```text
block_key = first 12 hex chars of SHA-256(kind + "\n" + content) + ":" + occurrence index
```

where content is:

- text blocks: plain text (Unicode NFC, whitespace collapsed, markup removed),
- `Image`: the `src` value (editing `alt` or `caption` keeps the key),
- `Carousel`: the ordered `src` values,

and the occurrence index counts earlier blocks with the same hash, so identical paragraphs get different keys. The plugin adds `data-block-key` to the rendered element (`BlogImage` and `BlogImageCarousel` forward the attribute to their outer element). The same script writes `app/blog/reaction-manifests.generated.ts` (gitignored, like the other generated files):

```ts
{ [articleId]: { slug, manifestHash, blocks: [{ key, kind }, ...] } }
```

`manifestHash` is SHA-256 of the ordered `key`/`kind` list.

**Registration (lazy, from the blog).** There is no CI step. When the blog's read route asks for an article's reactions it sends the `manifestHash` of its own build. If the reaction Worker has not registered that hash for the article, it answers `manifest_required`; the blog then calls `registerManifest` with the full block list from its bundle and repeats the read once. So the first reader after a deploy that changed an article registers the new manifest.

**Alignment (reaction Worker, pure function `alignManifest`).** The new manifest is aligned with the article's current blocks using the longest common subsequence on `block_key` (the technique `git diff` uses):

- matching keys keep their `block_id`;
- in each gap between matches, old and new blocks are paired in order, only between blocks of the same `kind`; a paired new block is an edit and inherits the old `block_id`, so reactions survive edits;
- leftover new blocks get a new `block_id`;
- leftover old blocks become `orphaned`.

**Aliases.** Every `block_key` ever registered for an article stays mapped to its `block_id` (`block_keys`). A browser holding a page from an older deploy can still write to its blocks, and re-registering an older manifest after a rollback maps back to the same blocks.

**Concurrency.** Two first readers can register at the same time. Registration writes in one D1 `batch()` (one SQL transaction; any failing statement rolls back the whole batch [S4]) whose first statement inserts `(article_id, version + 1)` into `article_manifests`. The loser fails on the primary key, then simply reads again.

Orphaned reactions stay in the database and are not shown. Large reorders or a split-and-rewrite of a paragraph can orphan reactions; this is accepted.

Preview deploys of the blog (PR previews on `blog-dev`) register their manifests into the dev database. If a preview changes an article, dev and the preview re-align that article back and forth; aliases keep the reactions, and only dev data is affected.

### 5. Data model (reactions D1)

There are no foreign keys across services and no articles table. Only blocks in the article's current manifest are displayed.

```sql
-- apps/reactions/migrations/0001_create_reaction_tables.sql
CREATE TABLE article_manifests (
  article_id    TEXT    NOT NULL,
  version       INTEGER NOT NULL,
  manifest_hash TEXT    NOT NULL,
  created_at    TEXT    NOT NULL,
  PRIMARY KEY (article_id, version)            -- doubles as the registration lock
);

CREATE TABLE reactable_blocks (
  block_id   TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  kind       TEXT NOT NULL,                    -- paragraph | heading | list_item | image | carousel
  status     TEXT NOT NULL,                    -- active | orphaned
  position   INTEGER,                          -- index in the current manifest; NULL when orphaned
  current_key TEXT,                            -- block_key in the current manifest; NULL when orphaned
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX reactable_blocks_by_article ON reactable_blocks (article_id, status);

CREATE TABLE block_keys (
  article_id TEXT NOT NULL,
  block_key  TEXT NOT NULL,
  block_id   TEXT NOT NULL,
  PRIMARY KEY (article_id, block_key)
);

CREATE TABLE reactions (
  block_id   TEXT NOT NULL,
  account_id TEXT NOT NULL,
  emoji      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (block_id, account_id, emoji)
);
CREATE INDEX reactions_by_account ON reactions (account_id, block_id);
```

- The primary key `(block_id, account_id, emoji)` makes add and remove idempotent and allows several different emoji per account per block. The limit of 5 per account per block is enforced in the same statement as the insert (`INSERT … SELECT … WHERE (SELECT count(*) …) < 5`), so it holds under concurrent writes.
- `reactable_blocks.current_key` lets the read path return each block under the key of the current manifest without reading `block_keys`.
- Display names are not stored; renames and account deletions need no write here.
- `emoji` is the exact Unicode emoji sequence. Values starting with `:` are reserved for custom emoji later (section 15).
- Migrations are additive only. An application rollback never undoes a migration.

### 6. Reactions RPC (the contract the blog uses)

Defined in `packages/contracts/src/reactions.ts` (types only), implemented by `Reactions extends WorkerEntrypoint` in `apps/reactions/src/index.ts`. Arguments are positional plain values (repository rule).

```ts
export type BlockKind = "paragraph" | "heading" | "list_item" | "image" | "carousel";
export type ManifestBlock = { key: string; kind: BlockKind };

export type Participant = { accountId: string; displayName: string | null; status: "active" | "deleted" | "unavailable" };
export type ReactionGroup = { emoji: string; count: number; reactedByViewer: boolean; participants: Participant[] }; // first 3 by time
export type BlockReactions = { blockKey: string; groups: ReactionGroup[] };
export type ViewerState = "anonymous" | "onboarding" | "active" | "suspended" | "deleted" | "unknown";

export type ReactionsErrorCode =
  | "caller_not_allowed" | "invalid_argument" | "manifest_required" | "block_not_found"
  | "invalid_emoji" | "emoji_limit_reached" | "account_not_active" | "rate_limited" | "accounts_unavailable";
export type ReactionsResult<T> = { ok: true; data: T } | { ok: false; error: { code: ReactionsErrorCode } };

export interface ReactionsRpc {
  getArticleReactions(articleId: string, manifestHash: string, viewerAccountId: string | null):
    Promise<ReactionsResult<{ blocks: BlockReactions[]; viewer: { state: ViewerState } }>>;
  registerManifest(articleId: string, manifestHash: string, blocks: ManifestBlock[]):
    Promise<ReactionsResult<{ version: number }>>;
  addReaction(articleId: string, blockKey: string, accountId: string, emoji: string):
    Promise<ReactionsResult<BlockReactions>>;
  removeReaction(articleId: string, blockKey: string, accountId: string, emoji: string):
    Promise<ReactionsResult<BlockReactions>>;
}
```

- Every method checks `this.ctx.props.caller` against a per-method allow-list (`blog` only) and returns `caller_not_allowed` otherwise.
- Arguments are validated once at the entrypoint (strings, lengths, at most 500 blocks per manifest).
- `getArticleReactions` returns only blocks with at least one reaction. Participants per group are the first three by `created_at`.
- Writes return the block's state after the write, so the browser can reconcile.
- Bugs and outages are thrown and logged; only expected failures use `ok: false`. Arguments (account IDs) are not logged.
- The contract only grows: new optional arguments or new methods; breaking changes get a new entrypoint name. The reaction Worker deploys before the blog.

### 7. Blog API routes

| Method and path | Sign-in | Calls | Purpose |
| --- | --- | --- | --- |
| `GET /api/reactions/{articleId}` | Optional | `Sessions.validate` (if a cookie is present), `getArticleReactions`, and on `manifest_required` `registerManifest` then `getArticleReactions` once more | Reactions for every block of the article, plus the viewer's state |
| `PUT /api/reactions/{articleId}/{blockKey}` body `{ "emoji": "👍" }` | Required | `Sessions.validate`, `addReaction` | Add the viewer's emoji to the block (idempotent) |
| `DELETE /api/reactions/{articleId}/{blockKey}` body `{ "emoji": "👍" }` | Required | `Sessions.validate`, `removeReaction` | Remove it (idempotent) |

- Unknown `articleId` (not in the blog's own manifests) → 404 without calling the reaction Worker.
- `PUT`/`DELETE` reject requests whose `Origin` is present and differs from the site's origin, or whose `Sec-Fetch-Site` is present and not `same-origin` (the session cookie is already `SameSite=Lax`; this is a second line).
- Error mapping: `not_signed_in` 401, `account_not_active` 403, `invalid_argument` / `invalid_emoji` 400, `block_not_found` 404, `emoji_limit_reached` 409, `rate_limited` 429, `accounts_unavailable` and thrown errors 503. The body is `{ "error": "<code>" }`.
- All responses are `Cache-Control: no-store`. Responses never contain email, provider IDs, session IDs or internal IDs.
- The binding client lives in `apps/blog/app/lib/reactions.ts`, following `app/lib/session-authority.ts` (lazy `cloudflare:workers` import, missing binding fails loudly).

### 8. Who can react

The blog decides who is signed in; the reaction Worker decides who may write.

| Viewer | How it is known | Behavior |
| --- | --- | --- |
| Not signed in | No valid `session_id` (blog) | The add button is visible; pressing it opens a sign-in dialog. Writes return 401. |
| `onboarding` (no display name yet) | `viewer.state` from `getArticleReactions` | Dialog: setting a display name enables reactions, with a link to `/membership/settings`. Writes return `account_not_active`. |
| `active` | same | Can react. |
| `suspended` | same | "You can't react right now." No reason shown. Writes return `account_not_active`. |
| `deleted` | Cannot sign in | Not applicable. |

On every write the reaction Worker looks the account up with `getAccountSummaries([accountId])` and requires `state === "active"`. If the account service is unavailable, the write fails with `accounts_unavailable` (fail closed). This replaces the first version's plan to add the account state to `/session/validate`: the rule stays in the service that owns reactions, and `Sessions` does not change.

### 9. Display names: the contract required from the account service

The reaction Worker needs one method on the account Worker's `Accounts` entrypoint. It is written down here as the **contract the account service must provide**, to be placed in `packages/contracts/src/account.ts` (types only). The account split design owns its implementation.

```ts
export type AccountSummary = {
  accountId: string;
  state: "onboarding" | "active" | "suspended" | "deleted";
  displayName: string | null; // null for onboarding and deleted accounts
};

// On the Accounts entrypoint, caller "reactions" allowed.
// AccountResult<T> is the account service's own result type ({ ok: true; data: T } | { ok: false; error: ... }).
getAccountSummaries(accountIds: string[]): Promise<AccountResult<{ accounts: AccountSummary[] }>>;
```

Rules:

- At most 100 IDs per call; duplicates are allowed and ignored. More than 100 is `invalid_argument` (or the account service's equivalent). The reaction Worker splits larger sets. D1 caps the number of bound parameters per query; the exact cap is **Not verified** here and is the account service's concern.
- Unknown and hard-deleted IDs are omitted. Soft-deleted accounts are returned with `state: "deleted"`.
- Returns no other fields (no email, provider data, timestamps).
- One D1 query on the account side (`WHERE public_id IN (…)`); it is on the read path of every article view.
- The name in issue #9 was `getDisplayNames`. It is renamed because it also returns the state that section 8 needs; one method serves both reads and writes.

On the read path the reaction Worker calls it once per request with the participants shown plus the viewer. If it fails, counts are still returned, participants get `status: "unavailable"` (shown as a neutral placeholder, distinct from "Deleted user"), and `viewer.state` is `"unknown"` (the UI disables the add button).

### 10. Deleted accounts

Reactions from deleted accounts are kept and counted, and shown as "Deleted user" with a gray `?` avatar. An ID that is omitted (unknown or hard-deleted) or returned with `state: "deleted"` is treated the same way. Account deletion needs no write in the reactions database.

### 11. Durable Objects: none in the first release

| Possible use | Needed? | Why |
| --- | --- | --- |
| Aggregation (counts per block) | No | One indexed D1 query per article and grouping in JavaScript handle hundreds of rows in well under a millisecond (section 13). A cached aggregate would need invalidation for no measurable gain. |
| Serializing concurrent writes | No | Each write is one statement on a primary key; the per-block limit is enforced inside the same statement. D1 runs statements one at a time per database [S4]. Manifest registration uses the version row as a lock (section 4). |
| Real-time updates for other readers | Not in the first release | This is the natural use: one Durable Object per article (`idFromName(articleId)`) holding hibernating WebSockets and broadcasting after each write. Sketched in section 15. |

Durable Objects are available on Workers Free with the SQLite backend [S5], so adding the real-time room later does not force a plan change.

### 12. Rate limits

- Writes: 30 per minute per account, with the Workers Rate Limiting binding in the reaction Worker (`limit({ key: accountId })`), returning `rate_limited`. The binding is GA and its limits are approximate and per Cloudflare location [S6]. Separate `namespace_id` values for dev and prod.
- Whether the Rate Limiting binding is available on the Workers Free plan is **Not verified**; slice R6 checks it with a dev deploy. If it is not, the limiter is left out: writes already require a signed-in active account and are capped at 5 emoji per block per account.
- Reads are not rate limited in the application. They are public and each is one Worker request on the blog either way.

### 13. CPU time and cost

Per article view the browser makes one extra request (`GET /api/reactions/{articleId}`). Estimates assume 1,000 views/day, about 100 blocks per article and up to a few hundred reactions per article.

| Path | Work | CPU estimate |
| --- | --- | --- |
| Blog `GET` route | Route dispatch in vinext, cookie parse, up to 2 RPC calls, JSON | **Not measured.** Article pages were measured below the Free limit in migration stage 2; an API route does less work than a page render. Measured in slice B3. |
| `getArticleReactions` | 2 D1 queries (I/O, not CPU), grouping ≤ 1,000 rows, 1 `Accounts` call | < 2 ms (estimate) |
| `registerManifest` (rare) | LCS on ≤ 500 × 500 keys, one `batch()` | < 2 ms for 100 blocks (estimate) |
| `addReaction` / `removeReaction` | 2 `Accounts` calls, 2–3 D1 statements | < 2 ms (estimate) |

- Whether the Free plan's 10 ms CPU limit applies to each Worker in a Service Binding chain separately or to their sum is **Not verified**. On Paid, CPU time of the Workers in the chain is billed together and binding calls add no request fee [S3]. Both readings fit the estimates; slice B3 records `cpuTime` for `blog-dev` and `reactions-dev` from Workers observability.
- Requests: about 1,000 extra blog requests per day, plus binding invocations (whether those count toward the Free 100,000/day is **Not verified**; even if they do, about 3,000/day).
- D1 rows read: about 300 per view (blocks via index, reactions, manifest) → about 300,000/day, 6% of the Free 5 million/day [S2]. Rows written: 2 per add (row plus index [S2]) and a few hundred per changed article. Storage: kilobytes.
- Result: fits Workers Free. If `Exceeded CPU` errors appear, the plan rule from the migration applies (move to Paid, $5/month).

### 14. Tests

Following the repository test policy: main cases and a few edge cases, through the entrypoint against the local D1, no coverage target. The reaction Worker uses the same tool versions as `session-authority` (`@cloudflare/vitest-pool-workers` 0.8, `vitest` 3).

| Where | What | Cases |
| --- | --- | --- |
| `apps/reactions` unit (`alignManifest`) | Pure alignment, it has real branching | unchanged manifest; edited paragraph keeps its `block_id`; inserted block gets a new ID; removed block is orphaned |
| `apps/reactions` unit (`isValidEmoji`) | Emoji validation | single emoji incl. ZWJ / flag / skin tone accepted; two emoji, plain text, `:custom:` rejected |
| `apps/reactions` integration (RPC → local D1, fake `Accounts`) | Read and registration | `manifest_required` then register then read; read after adds (counts, first 3 participants, `reactedByViewer`, viewer state); deleted and unavailable participants |
| same | Writes | add is idempotent; remove; non-active account rejected; unknown block key → `block_not_found`; sixth distinct emoji → `emoji_limit_reached`; caller other than `blog` rejected |
| `apps/blog` unit | Block keys at build time | keys stable when only `alt` changes; identical paragraphs get different keys; missing or duplicate frontmatter `id` fails |
| `apps/blog` unit | Route logic with a stub binding | `manifest_required` triggers one registration and one retry; signed-out write → 401; cross-origin write rejected |

The fake `Accounts` is a small auxiliary Worker in the Vitest Miniflare config that satisfies the contract type. Whether vitest-pool-workers 0.8 can bind a named entrypoint of an auxiliary Worker is **Not verified**; slice R5 checks it first, and the fallback is a self service binding to a test-only entrypoint, as `apps/session-authority/vitest.config.ts` already does. No UI tests and no end-to-end tests in the first release; the UI is checked by hand on the PR preview.

### 15. Built so it can be extended

- **Custom emoji.** `emoji` values starting with `:` (for example `:dan-wave:`) are reserved. Adding custom emoji means: a table of custom emoji in the reactions D1, images in R2, `isValidEmoji` accepting known names, and the picker showing them. No change to `reactions`.
- **Real-time updates.** An `ArticleRoom` Durable Object per article (SQLite backend, WebSocket Hibernation), exported from the reaction Worker. After a successful write the service calls the room, which broadcasts the block's new `BlockReactions` to connected readers. How the browser's WebSocket reaches the room (a blog route that forwards the upgrade over the binding, or a public route on the reaction Worker) is decided then; forwarding a WebSocket upgrade over a Service Binding is **Not verified**.
- **Full participant list.** A paginated `listParticipants(articleId, blockKey, emoji, cursor)` can be added to the contract without changing existing methods.

### 16. Environments, deployment and operations

| | dev | prod |
| --- | --- | --- |
| Branch | `develop` | `main` |
| Reaction Worker | `reactions-dev` (top level of `apps/reactions/wrangler.jsonc`) | `reactions` (`env.prod`) |
| Reactions D1 | `reactions-dev` | `reactions-prod` |
| Blog binding `REACTIONS` | `blog-dev` and PR previews → `reactions-dev` | `blog` → `reactions` |
| Account binding in the reaction Worker | `account-dev`, entrypoint `Accounts`, `props: { caller: "reactions" }` | `account`, same |

- The D1 database configuration and migrations live only in `apps/reactions` (owner decision 2026-12-13: a database sits in the folder of the service that owns it). Nothing is added to the root `db/`. `AGENTS.md`'s D1 section is updated in slice R2 to say so.
- A new workflow `.github/workflows/deploy-reactions.yml` mirrors `deploy-session-authority.yml`: tests, then `wrangler deploy` (develop) or `wrangler deploy --env prod` (main). Migrations are not applied by CI.
- Before a Worker binding change: `pnpm --dir apps/reactions exec wrangler deploy --dry-run` and `… --env prod --dry-run`.
- PR previews of the blog use `reactions-dev` and the dev D1, like `session-authority-dev` today.

**Order.** The blog's `REACTIONS` binding must point at a Worker that already exists. Whether `wrangler deploy` of the blog fails when the bound Worker does not exist is **Not verified**, and on a merge both deploy workflows run at the same time. So the feature goes in twice:

1. Integration 1 (`feature/reactions` → `develop`, then release to `main`): the reaction Worker (slices R1–R6) and the inert blog build changes (B1, B2: frontmatter IDs, `data-block-key` attributes). The blog has no binding yet.
2. Integration 2 (→ `develop`, then release to `main`): the blog binding, routes and UI (B3, B4).

**Operations (who and when).** No AI worker runs these.

| # | Operation | Who | When |
| --- | --- | --- | --- |
| O1 | `wrangler d1 create reactions-dev --location apac` and `wrangler d1 create reactions-prod --location apac`; give the IDs to the slice R2 author | Owner | Before slice R2 (its PR carries the real IDs; no placeholders) |
| O2 | `wrangler d1 migrations list reactions-dev --remote`, then `… apply reactions-dev --remote` | Owner | After R2 is merged, before integration 1 reaches `develop` |
| O3 | Same for `reactions-prod` with `--env prod` | Owner | Before the release of integration 1 to `main` |
| O4 | Account side: `getAccountSummaries` with caller `reactions` deployed (dev, then prod) | Account split's process | Before integration 1 (dev) / its release (prod) |
| O5 | First deploy of `reactions-dev` / `reactions` | CI on merge | Integration 1 / its release |
| O6 | Check `cpuTime` and errors for `blog-dev` and `reactions-dev` on the B3/B4 preview and dev | Owner or worker (read-only) | Integration 2 on dev, before its release |

No secrets are needed: every call between Workers is a Service Binding.

**Rollback.** Integration 2: revert the blog slices; the reaction Worker stays and is unused. Integration 1: `wrangler rollback` of the reaction Worker; the D1 tables stay (additive). Reaction data is never deleted by a rollback.

### 17. UI

- Only blocks with reactions show a reaction row: each emoji group shows the emoji, the count and up to three overlapping initial avatars. Avatar color is derived from `account_id`. Deleted users get a gray `?`.
- The add button appears on hover or focus (desktop) and as a visible tap target (touch). Hover is never the only way to reach it. Keyboard operation and screen-reader labels are required. Non-members see the button too (section 8 decides what happens when they press it).
- The picker shows a small curated set (open question 6). This is a frontend choice, not a server rule.
- Reactions are fetched after the article has rendered. Loading, empty and failed states are distinct; a failed read is never shown as zero reactions.
- Writes update optimistically, are serialized per block, and reconcile with the block state in the response. Across tabs the last committed write wins.
- Controls must not interfere with links, text selection or embedded components.
- One client component finds the article's `[data-block-key]` elements and attaches each row with a React portal, so the server-rendered article HTML does not change apart from the attributes.

### 18. Out of scope for the first release

- Custom emoji, real-time updates for other readers (owner decision 2026-12-13; section 15).
- A full participant list beyond the first three per emoji.
- Cleanup of orphaned reactions.
- Reactions on code blocks, tables and block quotes.

### Decisions and options not chosen

| Topic | Decided | Not chosen, and why |
| --- | --- | --- |
| Folder of this document | Keep `20261018_line_reactions/` | A new date folder: the issue #9 comment and the `feat/emoji` history point to this path; the "Status" section records the rewrite date. |
| Where the service lives | Separate Worker `apps/reactions` (decided before this rewrite) | Module inside the blog Worker: rejected earlier for coupling deploys and the D1 binding to the blog. |
| How the browser reaches it | Blog same-origin routes → Service Binding RPC | Public route on the reaction Worker: needs its own session validation, a public surface, and a second origin or route for cookies. |
| How sign-in is checked | Blog validates the cookie with `Sessions.validate`, passes the account ID; reaction Worker trusts `caller: "blog"` | Passing the session ID to the reaction Worker to validate itself: a second `Sessions` caller for no added trust (anyone who can deploy the blog can already set `props`). |
| Account state for write eligibility | Reaction Worker asks `getAccountSummaries` on each write | Adding state to `Sessions.validate` (first version): puts a reaction rule into the session service and changes a contract the account split is reshaping. |
| Display-name method | `getAccountSummaries` returning state and name | `getDisplayNames` (issue #9): same idea, renamed because it also returns state. |
| Manifest registration | Lazy, by the blog on first read with an unknown hash | GitHub Actions calling a public, HMAC-protected endpoint (first version): needs a public surface and a secret. `wrangler d1 execute` from CI: puts SQL outside the owning service. |
| Durable Objects | None in the first release | Per-article DO for aggregation or write ordering: D1 handles both (section 11). |
| Several emoji per user per block | Allowed, up to 5 distinct | One emoji per user per block (first version): issue #9 asks for multiple emoji. |
| Accepted emoji | Any single RGI emoji sequence (`/^\p{RGI_Emoji}$/v`); picker shows a curated set | Server allow-list equal to the picker: simpler, but each new emoji needs a deploy. If the `v` regex flag is unavailable in workerd (**Not verified**; the R3 tests run in workerd and show it), fall back to the allow-list. |
| Aggregation | In JavaScript from the article's reaction rows | SQL window functions: more rows of SQL to maintain for no measurable gain at this size. |
| Wrangler layout | Top level = dev, `env.prod` = prod (like `session-authority`) | Top level = prod (like the blog): a deploy without `--env` would hit production. |
| D1 location | `apac` hint | No hint: the primary would follow the creator's location; readers are mostly in Japan. |
| Database access | Raw SQL with `prepare` / `bind` / `batch` | ORM: repository convention. |
| Contract types | `packages/contracts` (type-only subpaths) | `wrangler types` across configs, or copying types by hand as `app/lib/session-authority.ts` does today. |

## Open questions

Each has a recommendation and none blocks the slices; the worker implementing them follows the recommendation unless the owner says otherwise.

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Final names of the account Worker, its `Accounts` entrypoint and `getAccountSummaries` | Reconcile with the account split design (CoS). Only names change here, not behavior. |
| 2 | Limit of distinct emoji per account per block | 5. Raise later without a migration. |
| 3 | Write rate limit | 30 per minute per account; drop the limiter if the binding is not on Free (section 12). |
| 4 | Show who reacted beyond the first three | Add `listParticipants` after the first release (section 15). |
| 5 | Delete orphaned reactions | Never in the first release; revisit if they become visible in storage. |
| 6 | Picker contents | 👍 ❤️ 😂 😮 🎉 🙏 👀 🤔. A frontend list, not a server rule. |
| 7 | Keep reactions of deleted accounts | Keep and show as "Deleted user" (first version's decision). Revisit if a deletion request asks for removal of content. |
| 8 | Two integrations instead of one | Yes, until it is verified that a blog deploy with a binding to a missing Worker is harmless. |

## Consequences

### Easier

- One language, one test tool and one deploy model for every Worker (blog, session-authority, account, reactions). No containers, no secrets between services.
- Authors write plain MDX: no tool to run, no identifiers in the body. Editing a post keeps its reactions in the common cases.
- Renames and account deletions need no data change in the reactions database.
- Swapping the account service only changes the binding target and the contract type.
- Real-time and custom emoji can be added without reworking the schema or the existing RPC methods.

### Harder

- Block identity depends on server-side alignment that is invisible in the source. Mistakes show up as orphaned reactions, not as errors.
- Every article view costs one extra blog request and an RPC fan-out (sessions, reactions, accounts). Display names depend on the account Worker being up.
- The first reader after a deploy that changed an article pays for the registration.
- Two Workers must be released in order (reaction Worker before the blog binding).

## Implementation slices

Each slice is one PR against `feature/reactions`, one purpose, about 10 files or fewer and about 300 hand-written lines (lockfiles and generated files not counted). Each must pass its app's type check, tests and build on its own. Merging any prefix of the list keeps `develop` working once integrated, because the blog only starts calling the reaction Worker in B3.

**Prerequisites from the account split** (implementation starts after these): the account Worker with `Accounts` deployed to dev (prerequisite 1), `packages/contracts` with `@blog/contracts/account` (prerequisite 2), and `getAccountSummaries` with caller `reactions` (prerequisite 3, or slice R0). R1–R4 and B1–B2 depend only on prerequisite 2 or on nothing, so they can be built while the account split finishes; R5 and later need the contract type, and integration 1 needs the method deployed.

| # | Name | Purpose (one sentence) | Files | Needs |
| --- | --- | --- | --- | --- |
| R0 | account-summaries (only if the account split lacks it) | Add `getAccountSummaries` to `Accounts` with caller `reactions` | `packages/contracts/src/account.ts`, the account Worker's entrypoint, service, repo, one test file (about 5) | Account split prerequisites 1–2 |
| R1 | reactions-scaffold | Create an empty `reactions` Worker with no public surface, its dependencies (including `@blog/contracts`) and its deploy workflow | `apps/reactions/{package.json, wrangler.jsonc, tsconfig.json, worker-configuration.d.ts, vitest.config.ts, src/index.ts, test/entrypoint.test.ts}`, `.github/workflows/deploy-reactions.yml`, `pnpm-lock.yaml` (the only slice on the reaction side that touches the lockfile) | Prerequisite 2 |
| R2 | reactions-schema | Add the reactions D1 binding and the first migration | `apps/reactions/wrangler.jsonc`, `migrations/0001_create_reaction_tables.sql`, `vitest.config.ts`, `test/apply-migrations.ts`, `worker-configuration.d.ts`, `AGENTS.md` | R1, O1 |
| R3 | reactions-domain | Pure functions for manifest alignment, emoji validation and grouping, with unit tests | `src/blocks/blocks.ts`, `src/reactions/reactions.ts`, `test/blocks.test.ts`, `test/reactions-domain.test.ts` | R1 |
| R4 | reactions-register | `registerManifest` through the entrypoint, stored with the version lock | `packages/contracts/{package.json (exports `./reactions`), src/reactions.ts}`, `src/index.ts`, `src/blocks/blocks.service.ts`, `src/blocks/blocks.repo.ts`, `test/register.test.ts` | R2, R3 |
| R5 | reactions-read | `getArticleReactions` with display names and viewer state from `Accounts` | `wrangler.jsonc` (account binding), `vitest.config.ts`, `test/fake-account-worker.ts`, `src/index.ts`, `src/reactions/reactions.service.ts`, `src/reactions/reactions.repo.ts`, `test/read.test.ts`, `worker-configuration.d.ts` | R4, prerequisite 3 (type) |
| R6 | reactions-write | `addReaction` / `removeReaction` with eligibility, per-block limit and rate limit | `wrangler.jsonc` (ratelimits), `src/index.ts`, `src/reactions/reactions.service.ts`, `src/reactions/reactions.repo.ts`, `test/write.test.ts`, `worker-configuration.d.ts` | R5 |
| B1 | blog-article-ids | Give every post a permanent `id` and fail the build when one is missing or duplicated | 5 posts in `apps/blog/app/blog/posts/`, `scripts/generate-posts.mjs`, `app/blog/utils.ts` (type) | — |
| B2 | blog-block-keys | Compute block keys at build time, render `data-block-key`, write the manifests | `scripts/reaction-blocks.mjs` (remark plugin), `scripts/generate-posts.mjs`, `app/components/blog-image.tsx`, `app/components/blog-image-carousel.tsx`, `scripts/reaction-blocks.test.ts`, `vitest.config.ts`, `.gitignore` | B1 |
| — | **Integration 1** | `feature/reactions` → `develop` → `main` (reaction Worker live, blog inert) | — | R1–R6, B1–B2, O2–O4 |
| B3 | blog-reaction-routes | Blog binding to `reactions`, binding client and the three API routes | `apps/blog/wrangler.jsonc`, `app/lib/reactions.ts`, `app/lib/reactions.test.ts`, `app/api/reactions/[articleId]/route.ts`, `app/api/reactions/[articleId]/[blockKey]/route.ts`, `apps/blog/package.json` + `pnpm-lock.yaml` (`@blog/contracts`, skipped if the account split already added it) | Integration 1 |
| B4 | blog-reaction-ui | Reaction rows, picker and dialogs under each block, with optimistic updates | `app/components/reactions/{article-reactions.tsx, reaction-row.tsx, emoji-picker.tsx, reaction-dialogs.tsx, reactions-state.ts}`, `app/blog/[slug]/page.tsx`, `app/global.css` | B2, B3 |
| — | **Integration 2** | → `develop` (check O6 on dev) → `main` | — | B3–B4 |

B4 follows section 17. Only `reactions-state.ts` (the optimistic update and reconcile logic) gets a unit test; the components are checked by hand on the PR preview.

## Sources

All read 2026-12-14.

- [S1] Workers limits (Free: 100,000 requests/day, 10 ms CPU, 50 subrequests): <https://developers.cloudflare.com/workers/platform/limits/>
- [S2] Workers pricing, D1 section (Free: 5 million rows read/day, 100,000 rows written/day, 5 GB; Paid inclusions) and D1 pricing (an index adds a written row): <https://developers.cloudflare.com/workers/platform/pricing/>, <https://developers.cloudflare.com/d1/platform/pricing/>
- [S3] Workers pricing, Service Bindings section (no extra request fee; CPU of the chain billed together): <https://developers.cloudflare.com/workers/platform/pricing/#service-bindings>. Read on 2026-11-24 for [Service Binding Authentication](../20261124_service_binding_authentication/index.md); **not re-read on 2026-12-14**.
- [S4] D1 Workers Binding API, `batch()` (statements run sequentially, as one SQL transaction; a failing statement rolls back the batch): <https://developers.cloudflare.com/d1/worker-api/d1-database/>
- [S5] Durable Objects pricing (available on Workers Free with the SQLite backend; Free limits fail operations when exceeded): <https://developers.cloudflare.com/durable-objects/platform/pricing/>
- [S6] Rate Limiting binding (configuration, approximate per-location limits, `delta`) and its GA announcement (2025-09-19): <https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/>, <https://developers.cloudflare.com/changelog/post/2025-09-19-ratelimit-workers-ga/>
- [S7] Vitest integration, `readD1Migrations` / `applyD1Migrations` (documented for `@cloudflare/vitest-plugin`; this repository pins vitest-pool-workers 0.8, whose equivalent is **Not verified**): <https://developers.cloudflare.com/workers/testing/vitest-integration/configuration/>
- [S8] D1 data location hints (`apac`) and `wrangler d1 create --location`: <https://developers.cloudflare.com/d1/configuration/data-location/>, <https://developers.cloudflare.com/workers/wrangler/commands/d1/>

Not verified (collected): Durable Object Free-tier request and duration quotas; whether the Free CPU limit is per Worker or summed across a binding chain; whether binding invocations count toward the Free daily request limit; Rate Limiting binding on Free; D1's bound-parameter cap; `\p{RGI_Emoji}` with the `v` flag in workerd; named-entrypoint auxiliary Workers in vitest-pool-workers 0.8; blog deploy behavior with a binding to a missing Worker; WebSocket upgrades over a Service Binding.
