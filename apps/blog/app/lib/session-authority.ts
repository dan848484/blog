import "server-only";

export type AccountState = "onboarding" | "active" | "suspended" | "deleted";

export type Account = {
  accountId: string;
  state: AccountState;
  displayName: string | null;
  createdAt: string;
  updatedAt: string;
  activatedAt: string | null;
  deletedAt: string | null;
  lastLoginAt: string | null;
};

type ApiSuccess<T> = {
  data: T;
};

type ApiFailure = {
  error: {
    errorType: string;
    message?: string;
  };
};

type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

// Shapes of the Service Bindings to session-authority (apps/session-authority/src/rpc.ts is the source of truth).
type RpcResult<T> = { ok: true; data: T } | { ok: false; error: { errorType: string; status: number; message: string } };

type SessionsBinding = {
  create(userId: string, ttlSec: number): Promise<RpcResult<{ sessionId: string; exp: number }>>;
  validate(sessionId: string): Promise<RpcResult<{ userId: string; exp: number }>>;
  logout(sessionId: string): Promise<RpcResult<Record<string, never>>>;
};

type AccountsBinding = {
  getByIdentity(provider: string, providerUserId: string): Promise<RpcResult<{ account: Account }>>;
  register(provider: string, providerUserId: string): Promise<RpcResult<{ account: Account }>>;
  updateDisplayName(accountId: string, displayName: string): Promise<RpcResult<{ account: Account }>>;
  delete(accountId: string): Promise<RpcResult<Record<string, never>>>;
};

type Bindings = { sessions: SessionsBinding; accounts: AccountsBinding };

const clientIdHeader = "x-client-id";
const timestampHeader = "x-timestamp";
const signatureHeader = "x-signature";
const nonceHeader = "x-nonce";
const textEncoder = new TextEncoder();

export class SessionAuthorityError extends Error {
  status: number;
  errorType: string;

  constructor(status: number, errorType: string, message: string) {
    super(message);
    this.name = "SessionAuthorityError";
    this.status = status;
    this.errorType = errorType;
  }
}

const getSessionAuthorityConfig = () => {
  const origin = process.env.SESSION_AUTHORITY_ORIGIN;
  const clientId = process.env.SESSION_AUTHORITY_CLIENT_ID;
  const clientSecret = process.env.SESSION_AUTHORITY_CLIENT_SECRET;

  if (!origin || !clientId || !clientSecret) {
    throw new Error("Missing session-authority configuration");
  }

  return {
    origin: origin.replace(/\/$/, ""),
    clientId,
    clientSecret,
  };
};

const bufferToHex = (buffer: ArrayBuffer) => {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const signCanonicalRequest = async (secret: string, canonicalRequest: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, textEncoder.encode(canonicalRequest));
  return bufferToHex(signature);
};

// Sort query params by key (then value) so the caller can send them in any order
// while client and server still compute the same canonical string to sign.
// Must stay identical to apps/session-authority/src/auth.ts#canonicalizeQuery.
const canonicalizeQuery = (search: string) => {
  const params = new URLSearchParams(search);
  const entries = Array.from(params.entries()).sort(([aKey, aValue], [bKey, bValue]) => {
    if (aKey !== bKey) {
      return aKey < bKey ? -1 : 1;
    }
    return aValue < bValue ? -1 : aValue > bValue ? 1 : 0;
  });

  return entries.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join("&");
};

const isCloudflareWorkers = () => globalThis.navigator?.userAgent === "Cloudflare-Workers";

// Returns the Service Bindings on Cloudflare Workers and null elsewhere (Vercel), where the HMAC client is used.
// `cloudflare:workers` only exists on Workers, so it is imported lazily and hidden from `next build`'s bundler.
// On Workers a missing binding is a deployment error; it must not fall back to HMAC (there is no HMAC secret there).
const getBindings = async (): Promise<Bindings | null> => {
  if (!isCloudflareWorkers()) return null;

  const { env } = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ "cloudflare:workers")) as {
    env: { SESSIONS?: SessionsBinding; ACCOUNTS?: AccountsBinding };
  };
  if (!env.SESSIONS || !env.ACCOUNTS) {
    throw new Error("Missing session-authority Service Bindings (SESSIONS, ACCOUNTS) on Cloudflare Workers");
  }

  return { sessions: env.SESSIONS, accounts: env.ACCOUNTS };
};

const unwrapRpcResult = <T>(result: RpcResult<T>) => {
  if (!result.ok) {
    throw new SessionAuthorityError(result.error.status, result.error.errorType, result.error.message);
  }
  return result.data;
};

// Calls the Service Binding when running on Workers, otherwise the HMAC-signed HTTP API.
const callSessionAuthority = async <T>(
  rpc: (bindings: Bindings) => Promise<RpcResult<T>>,
  http: () => Promise<T>,
) => {
  const bindings = await getBindings();
  if (bindings) return unwrapRpcResult(await rpc(bindings));
  return http();
};

const requestSessionAuthority = async <T>(method: string, pathname: string, body?: unknown) => {
  const config = getSessionAuthorityConfig();
  const rawBody = body === undefined ? "" : JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  // session-authority accepts each nonce once, so every request (including retries) needs a fresh one.
  const nonce = crypto.randomUUID();
  const requestUrl = new URL(pathname, `${config.origin}/`);
  const canonicalQuery = canonicalizeQuery(requestUrl.search);
  const canonicalRequest = [method.toUpperCase(), requestUrl.pathname, canonicalQuery, timestamp, nonce, rawBody].join("\n");
  const signature = await signCanonicalRequest(config.clientSecret, canonicalRequest);

  const headers: Record<string, string> = {
    [clientIdHeader]: config.clientId,
    [timestampHeader]: timestamp,
    [signatureHeader]: signature,
    [nonceHeader]: nonce,
  };

  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }

  const response = await fetch(requestUrl.toString(), {
    method,
    headers,
    body: body === undefined ? undefined : rawBody,
    cache: "no-store",
  });
  const payload = (await response.json()) as ApiResponse<T>;

  if (!response.ok) {
    const failure = payload as ApiFailure;
    throw new SessionAuthorityError(
      response.status,
      failure.error?.errorType ?? "session_authority_error",
      failure.error?.message ?? "Session authority request failed",
    );
  }

  return (payload as ApiSuccess<T>).data;
};

export const getSessionTtlSec = () => {
  const rawTtlSec = process.env.SESSION_TTL_SEC;
  if (!rawTtlSec) return 60 * 60 * 24 * 7;

  const ttlSec = Number(rawTtlSec);
  if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
    throw new Error("SESSION_TTL_SEC must be a positive number");
  }

  return ttlSec;
};

const isAccountNotFound = (error: unknown) =>
  error instanceof SessionAuthorityError && error.status === 404 && error.errorType === "account_not_found";

export const getAccountByIdentity = async (provider: string, providerUserId: string) => {
  try {
    return await callSessionAuthority(
      (bindings) => bindings.accounts.getByIdentity(provider, providerUserId),
      () =>
        requestSessionAuthority<{ account: Account }>(
          "GET",
          `/accounts/${encodeURIComponent(provider)}/${encodeURIComponent(providerUserId)}`,
        ),
    );
  } catch (error) {
    if (isAccountNotFound(error)) {
      return null;
    }
    throw error;
  }
};

export const createAccount = async (provider: string, providerUserId: string) => {
  return callSessionAuthority(
    (bindings) => bindings.accounts.register(provider, providerUserId),
    () =>
      requestSessionAuthority<{ account: Account }>("POST", "/accounts", {
        provider,
        provider_user_id: providerUserId,
      }),
  );
};

export const createSession = async (userId: string) => {
  const ttlSec = getSessionTtlSec();
  return callSessionAuthority(
    (bindings) => bindings.sessions.create(userId, ttlSec),
    () => requestSessionAuthority<{ sessionId: string; exp: number }>("POST", "/session/create", { userId, ttlSec }),
  );
};

export const validateSession = async (sessionId: string) => {
  return callSessionAuthority(
    (bindings) => bindings.sessions.validate(sessionId),
    () => requestSessionAuthority<{ userId: string; exp: number }>("POST", "/session/validate", { session_id: sessionId }),
  );
};

export const logoutSession = async (sessionId: string) => {
  return callSessionAuthority(
    (bindings) => bindings.sessions.logout(sessionId),
    () => requestSessionAuthority<Record<string, never>>("POST", "/session/logout", { session_id: sessionId }),
  );
};

export const updateAccountDisplayName = async (accountId: string, displayName: string) => {
  return callSessionAuthority(
    (bindings) => bindings.accounts.updateDisplayName(accountId, displayName),
    () =>
      requestSessionAuthority<{ account: Account }>("PUT", `/accounts/${encodeURIComponent(accountId)}`, {
        display_name: displayName,
      }),
  );
};

export const deleteAccount = async (accountId: string) => {
  return callSessionAuthority(
    (bindings) => bindings.accounts.delete(accountId),
    () => requestSessionAuthority<Record<string, never>>("DELETE", `/accounts/${encodeURIComponent(accountId)}`),
  );
};
