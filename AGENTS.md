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
