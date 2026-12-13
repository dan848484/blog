# Session Management

> **Implementation status (checked 2026-12-13):** Implemented. Cookie sessions are live (`session_id` cookie, `SessionsDO` in `apps/session-authority`). The JWT idea for backend-to-backend calls was not adopted: see [Server-to-Server Authentication](../20260318_server_to_server_authentication/index.md).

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
    We separate authentication mechanisms by trust boundary:
    browser–BFF communication uses cookie-based sessions for strong XSS resistance and immediate revocation,
    while BFF–service communication uses JWTs to enable stateless, scalable, and loosely coupled backend interactions.

なぜ分けるのか（本質）

ブラウザ ↔ BFF

- 敵は XSS / CSRF
- ブラウザは「信用できない実行環境」
- JSにトークンを持たせない設計が最優先
- HttpOnly Cookie → JSから読めない
- localStorage JWT と違い「盗まれて長期悪用」が起きにくい

＝ブラウザに最適な防御

BFF ↔ Components

- 敵は なりすまし・不正サービス
- 通信相手は「管理下のサーバ」
- スケーラビリティ・疎結合・検証コストが重要
- JWTは各サービスが ローカル検証
- セッションストア共有が不要
- 水平スケール・マルチリージョンと相性がいい

＝バックエンドアーキテクチャに最適

👉 同じ認証方式を使う理由がない

❌ 全部JWT（localStorage）

- XSS = 即死
- token revoke が地獄
- browserに内部権限が露出

❌ 全部Cookie session

- backend間でスケールしにくい
- session store共有が必要
- マイクロサービスに不向き

### Pro

- We can revoke a session
- XSS prevention(HTTP only cookie)
  - Browsers can't read it.
- Scalable between backend components since they can verify JWT token each.
  - Loosely coupled(疎結合) components
  - Downstream services can scale independently by validating JWTs locally without requiring shared session state.

### Con

- CSRF protections are required for state-changing requests because cookies are automatically attached by the browser.
- We must operate two mechanisms: session management at the BFF layer and JWT lifecycle management (TTL, rotation, key management) for inter-service calls.
- JWT revocation across services is non-trivial; we need short-lived tokens and/or a revocation strategy (e.g., jti blacklist, token versioning).
- Server-side session storage introduces operational dependencies (availability, scaling, TTL/cleanup monitoring).

## Consequences

What becomes easier or more difficult to do because of this change?
