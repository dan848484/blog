# Session Management

## Status

What is the status, such as proposed, accepted, rejected, deprecated, superseded, etc.?

accepted

## Context

What is the issue that we're seeing that is motivating this decision or change?

We need to decide which session manegement methods to implemnet.

The options are

- JWT in local storage
- Typical session in cookie
- JWT in cookie

## Decision

What is the change that we're proposing and/or doing?

[Consultation with ChatGPT](https://chatgpt.com/share/696eb76e-31dc-800d-ac61-e9030e68c80c)

- Typical session in cookie

I decided to implement the session management with the following.

- Frontend <-> BFF
  - Cookie session
- BFF <-> Other components
  - JWT token

## Consequences

What becomes easier or more difficult to do because of this change?
