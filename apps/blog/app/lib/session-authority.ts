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

const isCloudflareWorkers = () => globalThis.navigator?.userAgent === "Cloudflare-Workers";

// `cloudflare:workers` only exists on Workers, so it is imported lazily and hidden from the bundler's static analysis.
// There is no HTTP fallback: outside Workers, or with a binding missing, the call fails loudly.
const getBindings = async (): Promise<Bindings> => {
  if (!isCloudflareWorkers()) {
    throw new Error("session-authority is only reachable through Service Bindings on Cloudflare Workers");
  }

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

const callSessionAuthority = async <T>(rpc: (bindings: Bindings) => Promise<RpcResult<T>>) => {
  return unwrapRpcResult(await rpc(await getBindings()));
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
    return await callSessionAuthority((bindings) => bindings.accounts.getByIdentity(provider, providerUserId));
  } catch (error) {
    if (isAccountNotFound(error)) {
      return null;
    }
    throw error;
  }
};

export const createAccount = async (provider: string, providerUserId: string) => {
  return callSessionAuthority((bindings) => bindings.accounts.register(provider, providerUserId));
};

export const createSession = async (userId: string) => {
  const ttlSec = getSessionTtlSec();
  return callSessionAuthority((bindings) => bindings.sessions.create(userId, ttlSec));
};

export const validateSession = async (sessionId: string) => {
  return callSessionAuthority((bindings) => bindings.sessions.validate(sessionId));
};

export const logoutSession = async (sessionId: string) => {
  return callSessionAuthority((bindings) => bindings.sessions.logout(sessionId));
};

export const updateAccountDisplayName = async (accountId: string, displayName: string) => {
  return callSessionAuthority((bindings) => bindings.accounts.updateDisplayName(accountId, displayName));
};

export const deleteAccount = async (accountId: string) => {
  return callSessionAuthority((bindings) => bindings.accounts.delete(accountId));
};
