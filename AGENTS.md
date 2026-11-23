# AGENTS.md

## Workspace Overview

- This repository is a pnpm workspace rooted at `/Users/danfuji/Documents/Projects/blog`.
- The main projects currently live under `apps/`:
  - `apps/blog`
  - `apps/session-authority`
- `pnpm-workspace.yaml` includes both `apps/*` and `packages/*`.
- `packages/*` is reserved for future shared packages and does not currently exist in this repository.

### Repository Shape

Use this command when you need a quick view of the top-level structure:

```bash
tree -L 2 -a -I 'node_modules|.next|.wrangler|.git'
```

```text
.
├── .env.local
├── .gitignore
├── AGENTS.md
├── README.md
├── apps
│   ├── blog
│   └── session-authority
├── docs
│   └── design-doc
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
```

## Project Roles

- `apps/blog`: Next.js blog application.
- `apps/session-authority`: session and authentication-related Cloudflare Worker service.

## Dependency Rules

- Add dependencies to the specific app that uses them.
- Do not add runtime or app-specific dependencies to the workspace root.
- Only add root-level dependencies if the change is intentionally introducing shared workspace tooling.

## Environment Files

- Each app owns its own environment files under its app directory.
- Use app-local files such as `.env`, `.env.local`, and related variants inside `apps/blog` or `apps/session-authority` as needed.
- Do not rely on root-level environment files for app runtime configuration.

## Generated and Runtime Files

- Do not manually edit generated or runtime directories such as `.next` and `.wrangler`.
- Ignore `node_modules` when inspecting or editing source code unless the task explicitly requires package internals.

## D1 Database Configuration Synchronization

- `db/wrangler.jsonc` manages the shared D1 databases, while `apps/session-authority/wrangler.jsonc` defines the D1 bindings used by the Worker at runtime.
- When a D1 database is created, renamed, replaced, or receives a new database ID, update both Wrangler configuration files in the same change.
- Keep `database_name` and `database_id` synchronized for every affected environment: development/default, `stg`, and `prod`.
- Do not leave a placeholder database ID in the Worker configuration after the corresponding database has been created and its real ID is present in `db/wrangler.jsonc`.
- Before completing a Worker database-binding change, compare the two configurations and run a Wrangler deployment dry-run for each affected environment. Use `pnpm --dir apps/session-authority exec wrangler deploy --dry-run` for the default (dev) environment, which targets the `session-authority-dev` Worker and the `accounts-dev` database, and add `--env stg` or `--env prod` for named environments. The production Worker is `session-authority` and is only reachable through `--env prod`; never run a non-dry-run `wrangler deploy` without an explicit `--env`.
- Schema migrations remain under `db/migrations/`; do not duplicate migration files under the Worker app merely to keep the binding configuration synchronized.

## Validation Rules

- For changes in `apps/session-authority`, run unit tests with:

```bash
pnpm --dir apps/session-authority test
```

- For cross-project auth or session changes, validate each affected app individually rather than assuming a single workspace-wide test command.

## Working Boundaries

- Prefer changes that stay within a single project unless the task explicitly affects shared auth or API behavior.
- When a change touches both apps, keep the contract between them explicit and verify both sides independently.

## Coding Guideline

Make sure you follow these guidelines when coding.

### Multiple arguments are preffered instead of passing an object.

```
//NG
func({a:"a", b:"b"});

//OK
func("a","b");
```
