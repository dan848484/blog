# Account Registration

> **Implementation status (checked 2026-12-13):** Partly implemented. Phase 1 is done (`session-authority` owns the account APIs, exposed over RPC and HTTP, backed by D1). Phase 2, extracting a separate Account component, has not been started.

## Context

`session-authority` currently owns session-related backend behavior such as session creation, validation, logout, and debug.

We need to add account registration behavior for the current product requirement. The current registration flow is:

- Yahoo identity federation completes
- a user record exists but is not yet fully usable
- the user provides a display name
- the account becomes active

We expect that account-related behavior may become large enough in the future to justify an independent Account backend component. However, creating that component now would be premature because the current requirement is narrower: we only need a registration path that works with the current architecture.

The design must therefore satisfy two goals at the same time:

- support the current requirement without introducing an unnecessary new backend component
- preserve a clean extraction path so account behavior can later move out of `session-authority` with minimal redesign

The `users` and `user_identities` tables in D1 are the source of truth for registration-related state.

## Decision

We will implement account-registration-related backend behavior in two phases.

### Phase 1

In Phase 1, `session-authority` will own both session APIs and account-registration-related APIs.

`session-authority` will be the only backend component allowed to mutate `users` and `user_identities` for registration behavior. Next.js on Vercel will call `session-authority` over HTTP and will not write to D1 directly.

This allows us to deliver the current requirement quickly while keeping account writes, identity handling, and session issuance inside a trusted server-side boundary.

### Phase 2

In Phase 2, account-specific behavior will move into an independent Account backend component.

At that point:

- the Account component will own registration, onboarding completion, profile data, and linked identities
- `session-authority` will narrow to session issuance, validation, revocation, and service-to-service auth boundary concerns

The Phase 1 API shape should therefore describe account operations rather than exposing session-internal concepts, so that the behavior can later move behind a dedicated Account component without forcing a product-level redesign.

## Phase 1

Phase 1 places account registration logic inside `session-authority`.

### Responsibilities

`session-authority` is responsible for:

- Yahoo identity lookup
- create-or-resume behavior for a user registering via Yahoo
- creating a `users` record in `onboarding`
- creating a `user_identities` record with `provider` and `provider_user_id`
- completing profile setup by accepting `display_name`
- transitioning a user from `onboarding` to `active`
- issuing a session after successful registration or successful login resume

### Boundary

The backend boundary in Phase 1 is:

```txt
Next.js on Vercel -> session-authority -> D1
```

Next.js is responsible for browser-facing flow control and calling backend APIs. It is not responsible for direct writes to D1, identity-linking rules, or account state transitions.

### Minimal API Surface

The Phase 1 design should include account-oriented backend operations at the behavior level:

- an identity-based registration or start-or-resume operation
- a profile completion operation for `display_name`
- the existing session operations for create, validate, logout, and debug

The exact endpoint paths can be decided during implementation, but they should be named as account operations rather than hidden session-only internals.

### State Model

The account lifecycle required for Phase 1 is:

- `onboarding`
- `active`

Behavioral meaning:

- `onboarding`: Yahoo identity is linked and the user record exists, but required profile completion has not finished
- `active`: the user has completed required onboarding and can use the application normally

Future states such as `suspended` and `deleted` may exist in the schema, but they are not part of the required Phase 1 registration flow.

### Data Model Assumptions

Phase 1 relies on the following D1 assumptions:

- `users.state` starts as `onboarding`
- `users.display_name` may be `NULL` until onboarding completes
- `user_identities` enforces `UNIQUE (provider, provider_user_id)`

These rules allow the system to resume an unfinished registration safely and prevent the same external identity from being attached to multiple users.

### Database Topology

The users domain will use separate D1 databases per environment.

The preferred database names are:

- `accounts-dev`
- `accounts-stg-db`
- `accounts-prod-db`

Each environment-specific database contains the same schema:

- `users`
- `user_identities`

The shared migrations for this schema remain under:

- `db/migrations/users/`

Environment separation happens at the database level, not in table names.

Example structure:

```txt
accounts-dev database:
  users
  user_identities

accounts-stg-db database:
  users
  user_identities

accounts-prod-db database:
  users
  user_identities
```

In Phase 1, `session-authority` writes to the account database for the current environment. Next.js still calls `session-authority` and does not write to D1 directly.

This topology is preferred because it:

- reduces the risk of cross-environment accidents
- keeps migrations reusable across environments
- keeps SQL simpler by using environment-neutral table names
- aligns with D1's small-database model and per-database 10 GB limit
- leaves room to add more domain-specific databases later, such as `billing-prod` or `audit-prod`

The following naming approach is intentionally not chosen:

- `prod_user`
- `dev_user`
- `stg_user`
- `prod_billing`

That approach makes schema names and SQL environment-dependent and becomes harder to evolve as the system grows.

If we need further separation in the future, the order of expansion is:

1. separate by environment
2. add more domain-specific databases as needed
3. only consider tenant- or entity-level fragmentation when there is a concrete scaling need

## Phase 2

Phase 2 extracts account behavior into an independent Account backend component.

### Target Architecture

The target backend shape is:

```txt
Next.js on Vercel -> Account component
Next.js on Vercel -> session-authority
session-authority <-> Account component
```

The Account component becomes the owner of account state and identity lifecycle. `session-authority` remains focused on session and authentication concerns.

### Responsibility Split

The Account component will own:

- registration and create-or-resume logic
- onboarding completion
- profile data management
- linked identity management
- account lifecycle state transitions

`session-authority` will own:

- session issuance
- session validation
- session revocation
- service-to-service authentication and authorization boundary

### Interaction Shape

When account state is relevant to session issuance, `session-authority` should call the Account component or consume its authoritative account state before issuing or validating session-related outcomes.

This preserves a clean separation:

- account truth comes from the Account component
- session truth comes from `session-authority`

### Migration Intent

Phase 1 should be implemented so the extraction is mostly a move of ownership, not a redesign.

That means:

- account-related APIs introduced in Phase 1 should be expressed as account operations
- D1 writes for registration should be isolated behind clear functions or modules inside `session-authority`
- Next.js should depend on backend account behavior, not on D1 details or session-internal shortcuts

## Why This Split

Phase 1 is intentionally colocated in `session-authority` because it is the fastest and lowest-complexity way to satisfy the current requirement.

Benefits in Phase 1:

- no extra deployable component is needed yet
- D1 access stays server-side
- Yahoo identity handling, account state, and session issuance can be coordinated in one trusted backend boundary
- Next.js avoids holding Cloudflare D1 access credentials or reimplementing domain rules

Phase 2 is still planned because account behavior is a distinct domain from session behavior.

Benefits of the future split:

- a cleaner domain boundary
- easier future evolution of profile features
- easier future evolution of identity linking and provider expansion
- less long-term coupling between account lifecycle and session mechanics

## Consequences

### Easier Now

- fast implementation for the current requirement
- no new backend component to deploy and operate
- no direct D1 access from Next.js

### Harder Later

- extraction work will still be required
- `session-authority` temporarily contains both session and account responsibilities
