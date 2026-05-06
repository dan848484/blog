# Blog

This is my blog where I share my thoughts and experiences from my tech career.

## apps/blog environment

The Next.js app calls `session-authority` for account registration and session lifecycle APIs.

Required server-side environment variables:

- `SESSION_AUTHORITY_ORIGIN`: session-authority origin, for example `http://localhost:8787`
- `SESSION_AUTHORITY_CLIENT_ID`: HMAC client id allowed by session-authority
- `SESSION_AUTHORITY_CLIENT_SECRET`: HMAC shared secret for the client id
- `SESSION_TTL_SEC`: optional session TTL in seconds; defaults to 7 days
