# Line Reactions

## Status

Proposed (2026-10-18). Decisions below were agreed in discussion.

## Context

Readers should be able to leave emoji reactions on individual parts of an article and see who reacted. Articles are MDX files in `apps/blog/app/blog/posts/*.mdx`, rendered with `next-mdx-remote-client/rsc` by the Next.js blog on Vercel. Accounts and sessions are handled by `session-authority` (see `20260426_account_registration`).

Constraints:

- Article source stays in Git. Reaction data lives in its own database.
- The author must not have to manage identifiers inside the article body.
- Articles stay statically generated; a reaction outage must not break article rendering.
- `session-authority` is expected to narrow to session management over time, and account behavior is expected to move to a future Kotlin account service. New dependencies on `session-authority` should be minimal and easy to replace.

## Decision

### Architecture

```text
Browser ── Next.js blog on Vercel (article HTML + same-origin reaction API routes)
                │
                ├── session-authority    (session validation)
                └── ReactionService      (HMAC-signed server-to-server)
                      Worker (routing, bindings, rate limits)
                        └── Kotlin/Spring Boot on Cloudflare Containers (reaction behavior)
                              ├── D1 adapter in the Worker → reactions D1
                              └── session-authority POST /display-names/batch
```

- ReactionService is a Kotlin/Spring Boot application running on Cloudflare Containers, fronted by a Worker.
- D1 is only reachable through a Worker binding, so the fronting Worker exposes a restricted, domain-specific adapter (no arbitrary SQL) to the container.
- The browser only talks to same-origin Next.js routes. Next.js validates the `session_id` cookie through `session-authority`, then calls ReactionService with the resolved account ID over a signed request using the existing HMAC scheme (`x-client-id` / `x-timestamp` / `x-signature`, see `20260318_server_to_server_authentication`). ReactionService never trusts an account ID supplied by the browser.
- Mutation routes in Next.js enforce an Origin check.

### Identifiers

| Identifier | Source | Notes |
| --- | --- | --- |
| `article_id` | `id` field in each article's frontmatter (UUID) | Written once per article and never changed. Slugs can be renamed freely. The build fails if an article has no `id` or two articles share one. Existing articles get an `id` once at rollout. |
| `account_id` | `users.public_id` | Same value as the session's `userId`. The internal integer `users.id` is never used outside `session-authority`. |
| `block_key` | Computed at build time from block content | Used in the DOM and in API paths. See below. |
| `block_id` | Assigned by ReactionService | Opaque, stable identity of a block. Reactions reference `block_id`. |

### Reactable blocks and identity

The reactable unit is a semantic MDX block: paragraphs, headings, list items (each item is its own block), and image blocks (`Image`, `BlogImage`, `BlogImageCarousel`). Visual lines and source lines are not stable and are not used.

No identifiers are written into the MDX body. Instead:

1. **Build time.** A rehype plugin walks the article tree and computes `block_key = hash(content) + ":" + occurrence index` for each block. The occurrence index distinguishes identical blocks. Content is:
   - Text blocks: normalized text (Unicode NFC, collapsed whitespace, markup removed).
   - `Image` / `BlogImage`: the `src`. Editing `alt` does not change the key.
   - `BlogImageCarousel`: the ordered list of image `src` values.

   The key is rendered as `data-block-key` on the block element. The same code emits an ordered block manifest per article.
2. **Registration.** On deploy, the manifest is sent to ReactionService. ReactionService aligns it with the article's previously registered manifest using the longest common subsequence (LCS, the same technique `git diff` uses) on `block_key`:
   - Matching keys keep their `block_id`.
   - In each gap between matched blocks, old and new blocks are paired in order, only between blocks of the same kind (paragraph with paragraph, image with image, and so on). A paired new block is treated as an edit and inherits the old `block_id`, so reactions are kept when a block is edited.
   - Leftover new blocks get a new `block_id`.
   - Leftover old blocks are orphaned.
3. **Aliases.** Every `block_key` ever registered stays mapped to its `block_id`. Pages that are cached or rolled back keep working, because their old keys still resolve.

Orphaned reactions remain in the database but are not displayed, since there is no block on the current page to show them under. Large reorders or simultaneous split-and-rewrite edits can orphan reactions. This is accepted.

### Data model (reactions D1)

There is no articles table in this database, and no foreign keys across services. Inconsistency is expected and handled at read time: only blocks in the article's current manifest are displayed.

```sql
reactable_blocks (
  block_id    TEXT PRIMARY KEY,
  article_id  TEXT NOT NULL,
  status      TEXT NOT NULL,  -- active | orphaned
  position    INTEGER,        -- position in the current manifest
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
)

block_keys (
  article_id  TEXT NOT NULL,
  block_key   TEXT NOT NULL,
  block_id    TEXT NOT NULL,
  PRIMARY KEY (article_id, block_key)
)

reactions (
  block_id        TEXT NOT NULL,
  account_id      TEXT NOT NULL,
  emoji_sequence  TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (block_id, account_id)
)
```

- The `(block_id, account_id)` primary key enforces one emoji per account per block. Pressing the same emoji removes it; pressing a different one replaces it.
- Display names are not stored. They are resolved at read time (see below), so renames need no write in this database.
- The emoji identity is the Unicode emoji sequence. The API validates a single emoji grapheme (including flags, skin tones and ZWJ sequences, which are never split or stripped) but does not restrict it to the frontend picker list.

### API (via Next.js same-origin routes)

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `GET /articles/{articleId}/reactions` | Public | Reactions for every block, grouped by block and emoji: count plus up to three participants. Not cached. |
| `GET /articles/{articleId}/reactions/me` | Member | The caller's emoji per block. Never cached. |
| `GET /articles/{articleId}/blocks/{blockKey}/reactions/{emoji}/participants` | Public | Paginated full participant list. |
| `PUT /articles/{articleId}/blocks/{blockKey}/reaction` `{ "emoji": "👍" }` | Active member | Set or replace the caller's emoji. Idempotent. |
| `DELETE /articles/{articleId}/blocks/{blockKey}/reaction` | Active member | Remove the caller's emoji. Idempotent. |

- No reaction response is cached (`Cache-Control: no-store`), so new reactions are visible to other readers immediately. Traffic is low enough that this costs little; a short shared cache on the public read can be added later if load requires it. `/me` must never be cached in any case.
- Public responses expose only display names and participant identifiers needed for avatars. They never expose email, provider IDs, session IDs or account state.
- Writes return the block's authoritative state.
- Rate limits are applied at the Worker edge, both per IP and per account.

### Write eligibility

Only `active` accounts can react.

`/session/validate` is extended to return the account state alongside `userId` and `exp`. Next.js uses it to choose the dialog below and rejects the write before calling ReactionService. This keeps the check in the session path and needs no account lookup by ID.

| Caller | Behavior |
| --- | --- |
| Not signed in | Dialog prompting sign-in. |
| `onboarding` (no display name yet) | Dialog explaining that setting a display name enables reactions, with a link to `/membership/settings`. |
| `suspended` | "You can't react right now." No reason is shown. |
| `deleted` | Cannot sign in, so not applicable. |

### Display names

ReactionService resolves display names in bulk from `session-authority`:

```text
POST /display-names/batch
{ "accountIds": ["a1", "a2", "a3"] }

200 { "data": { "displayNames": { "a1": "Dan", "a3": "Ken" } } }
```

- Returns display names only.
- Deleted and unknown accounts are omitted. `onboarding` accounts are omitted. `suspended` accounts are included.
- Request size is capped (for example, 100 IDs).
- The path is deliberately outside `/accounts/*`. The `next-web` client's allowed routes include `/accounts/*`, and `resolveAccountRoute` would treat `/accounts/<segment>` as an account ID. A new `reaction-service` HMAC client is added to `session-authority`, and only that client is allowed this route.
- This endpoint is a stopgap. It stays minimal, and ReactionService hides it behind a `DisplayNameProvider` interface so it can be replaced by the future account service without other changes.

### Deleted accounts

Reactions from deleted accounts are kept and counted, and are shown as "Deleted user" with a gray `?` avatar. Because deleted and hard-deleted accounts are simply absent from the display-name response, account deletion requires no write in the reactions database.

### UI

- Only blocks with reactions show a reaction row: each emoji group shows the emoji, a count, and up to three overlapping initial avatars. Avatar color is derived deterministically from `account_id`.
- Members get an add button on hover or focus (desktop) and a visible tap target (touch). Hover is never the only way to reach it. Keyboard operation and screen-reader labels are required.
- The picker shows a small curated set of common emoji. This is a frontend choice, not a server limit.
- Reaction data is fetched after page load. Loading, empty and failed states are distinct; a failed read is never shown as zero reactions.
- Writes update optimistically, then reconcile with the server response. Pending writes are serialized per block. Across tabs, the last committed write wins.
- Reaction controls must not interfere with links, text selection or embedded components.

### Deployment

- Separate staging and production databases and configuration.
- Order: reactions D1 migration → ReactionService → `session-authority` with `/display-names/batch` and the account state in `/session/validate` → manifest registration → blog.
- Manifest registration runs in GitHub Actions on push to `main`. Vercel deploys the blog independently, so there can be a short window where a new block key is not yet registered. Writes to unregistered keys are rejected, and the UI treats them as temporarily unavailable.
- Schema changes are additive and compatible with the previous service release. An application rollback does not undo a migration.
- CI runs Gradle tests, the container build, Worker checks, the blog build (including frontmatter `id` validation), manifest generation, and a smoke test.

### Out of scope for the first release

- Custom emoji (R2 behind a custom domain plus CDN cache)
- Realtime updates for other readers
- Cleanup jobs for orphaned reactions

## Open Questions

None at this time. Normalization and pairing rules above are initial defaults and may be tuned during implementation without changing the design.

## Consequences

### Easier

- Authors write plain MDX. No tool to run, no Git hook, no identifiers in the body.
- Editing an article keeps its reactions in the common cases.
- Renames and account deletions need no data migration in the reactions database.
- Replacing `session-authority` with a future account service only touches `DisplayNameProvider`.

### Harder

- Block identity depends on server-side alignment, which is not visible in the source. Mistakes show up as orphaned reactions, not as errors.
- Spring Boot on Containers adds cold starts and a Worker-to-container-to-Worker hop for every D1 access.
- Read paths depend on `session-authority` for display names; when it is unavailable, names cannot be shown. Counts are still returned, and participants fall back to a generic placeholder distinct from "Deleted user".
