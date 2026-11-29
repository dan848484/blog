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

export const getAccountByIdentity = async (provider: string, providerUserId: string) => {
  try {
    return await requestSessionAuthority<{ account: Account }>(
      "GET",
      `/accounts/${encodeURIComponent(provider)}/${encodeURIComponent(providerUserId)}`,
    );
  } catch (error) {
    if (error instanceof SessionAuthorityError && error.status === 404 && error.errorType === "account_not_found") {
      return null;
    }
    throw error;
  }
};

export const createAccount = async (provider: string, providerUserId: string) => {
  return requestSessionAuthority<{ account: Account }>("POST", "/accounts", {
    provider,
    provider_user_id: providerUserId,
  });
};

export const createSession = async (userId: string) => {
  return requestSessionAuthority<{ sessionId: string; exp: number }>("POST", "/session/create", {
    userId,
    ttlSec: getSessionTtlSec(),
  });
};

export const validateSession = async (sessionId: string) => {
  return requestSessionAuthority<{ userId: string; exp: number }>("POST", "/session/validate", {
    session_id: sessionId,
  });
};

export const logoutSession = async (sessionId: string) => {
  return requestSessionAuthority<Record<string, never>>("POST", "/session/logout", {
    session_id: sessionId,
  });
};

export const updateAccountDisplayName = async (accountId: string, displayName: string) => {
  return requestSessionAuthority<{ account: Account }>("PUT", `/accounts/${encodeURIComponent(accountId)}`, {
    display_name: displayName,
  });
};

export const deleteAccount = async (accountId: string) => {
  return requestSessionAuthority<Record<string, never>>("DELETE", `/accounts/${encodeURIComponent(accountId)}`);
};
