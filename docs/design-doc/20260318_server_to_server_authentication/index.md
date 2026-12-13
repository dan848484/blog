# Server-to-Server Authentication

> **Implementation status (checked 2026-12-13):** Partly superseded. The HMAC scheme is implemented (`apps/session-authority/src/auth.ts`) and still serves callers outside Cloudflare, such as the ops tool and the blog's non-Workers fallback. Callers on Workers use Service Bindings instead: see [Service Binding Authentication](../20261124_service_binding_authentication/index.md). The Vercel-hosted blog described below no longer serves traffic (production moved to Cloudflare Workers on 2026-12-13); the Vercel deployment stays only as a rollback target until it is deleted in Stage 6 of the migration plan.

## Context

`session-authority` is a Cloudflare Worker that exposes session APIs such as:

- `/session/create`
- `/session/validate`
- `/session/logout`
- `/session/debug`

Today, these endpoints are callable over HTTP without verifying who the caller is. That means any party that knows the endpoint and request shape can attempt to invoke them.

This is a problem because the intended caller is our Next.js server running on Vercel, not arbitrary internet clients. Since the caller runs outside Cloudflare, we cannot rely on Cloudflare-internal mechanisms such as Service Bindings. The communication must cross the public internet.

We need an authentication mechanism for server-to-server requests that:

- proves the caller is an authorized backend service
- detects request tampering in transit
- reduces replay risk
- allows per-caller authorization in the future
- is simple enough to implement and operate in our current architecture

We considered the following options:

- no authentication
- static API key
- HMAC-based request signing with a shared secret
- signed JWT or JWS between services

## Decision

We will protect `session-authority` with HMAC-based request signing.

The Next.js server on Vercel will sign each outgoing request with a shared secret. The Cloudflare Worker will recompute the signature and reject requests that do not match.

The request will include headers such as:

- `x-client-id`
- `x-timestamp`
- `x-signature`

The signature input will be a canonical string composed from:

- HTTP method
- request path
- timestamp
- raw request body

For example:

```txt
POST
/session/validate
1712345678
{"session_id":"abc"}
```

The Worker will:

- look up the shared secret for `x-client-id`
- verify that `x-timestamp` is within an allowed window
- recompute the HMAC signature
- reject the request if the signature does not match
- optionally enforce route-level authorization per client

We will use this mechanism only for server-to-server calls. The shared secret must never be exposed to browsers or client-side JavaScript.

## Why HMAC

HMAC is the best fit for the current system because it gives us strong enough protection without introducing the operational weight of asymmetric key management.

### Benefits

- The shared secret itself is never sent over the network.
- A third party cannot generate a valid signature unless it knows the secret.
- If the path or body is modified, signature verification fails.
- `x-timestamp` allows us to reject stale requests and reduce replay risk.
- `x-client-id` gives us a clean hook for per-caller authorization.
- Each caller can have its own secret, making rotation and revocation easier.
- It is significantly simpler than introducing JWT/JWS-based service authentication for a single trusted caller path.

### Limits

- If the shared secret leaks, an attacker can generate valid signatures.
- Timestamp checks reduce replay risk but do not fully eliminate immediate replay on their own.
- This mechanism authenticates the calling service, not the end user.
- If the Next.js server itself is compromised, HMAC does not help.

## Why Not The Other Options

### No Authentication

This leaves the public HTTP endpoints callable by unintended parties and does not satisfy the trust-boundary requirement.

### Static API Key

A single API key in a header is simpler, but it has meaningful weaknesses:

- the request body and path are not protected from tampering
- replay protection is weak or absent
- authorization is coarser
- leaked credentials can be replayed directly

This may be acceptable as a temporary safeguard, but it is weaker than HMAC request signing.

### JWT or JWS

JWT/JWS-based service authentication is viable, but it is heavier than what we need right now.

It introduces more design and operational work:

- key generation and storage
- public/private key distribution
- key rotation policy
- token issuance policy
- claim design and validation rules

For a small number of trusted backend callers, HMAC provides a better cost-to-value ratio.

## Authorization Model

Authentication answers whether the caller is one of our trusted backend services.

Authorization answers what that caller is allowed to do.

We should keep these concerns separate and support route-level authorization keyed by `x-client-id`.

Example:

- `next-web` can call `/session/create`, `/session/validate`, and `/session/logout`
- `ops-tool` can call `/session/debug`

`/session/debug` is especially sensitive and should either:

- require a separate client ID and secret, or
- be disabled entirely outside controlled environments

## Security Properties

This design helps defend against:

- unauthorized third-party servers calling the API directly
- request tampering between sender and receiver
- reuse of old captured requests outside the allowed timestamp window
- over-broad access by separating clients and permissions

This design does not by itself defend against:

- compromise of the Next.js server
- compromise of secret storage
- browser-side misuse if secrets are ever exposed to the client
- immediate replay within the timestamp window unless we add nonce tracking
