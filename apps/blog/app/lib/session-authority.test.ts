import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const account = {
  accountId: "acc_1",
  state: "active",
  displayName: "Dan",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  activatedAt: null,
  deletedAt: null,
  lastLoginAt: null,
};

const sessions = { create: vi.fn(), validate: vi.fn(), logout: vi.fn() };
const accounts = { getByIdentity: vi.fn(), register: vi.fn(), updateDisplayName: vi.fn(), delete: vi.fn() };
const workersEnv: Record<string, unknown> = {};

vi.mock("cloudflare:workers", () => ({ env: workersEnv }));

const loadClient = () => import("./session-authority");

describe("session-authority client on Cloudflare Workers", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    vi.stubGlobal("fetch", vi.fn());
    workersEnv.SESSIONS = sessions;
    workersEnv.ACCOUNTS = accounts;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
    delete workersEnv.SESSIONS;
    delete workersEnv.ACCOUNTS;
  });

  it("returns the data of a successful RPC call without using fetch", async () => {
    sessions.validate.mockResolvedValue({ ok: true, data: { userId: "u1", exp: 123 } });
    const { validateSession } = await loadClient();

    await expect(validateSession("s1")).resolves.toEqual({ userId: "u1", exp: 123 });
    expect(sessions.validate).toHaveBeenCalledWith("s1");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes the configured session TTL to Sessions.create", async () => {
    vi.stubEnv("SESSION_TTL_SEC", "60");
    sessions.create.mockResolvedValue({ ok: true, data: { sessionId: "s1", exp: 1 } });
    const { createSession } = await loadClient();

    await createSession("u1");
    expect(sessions.create).toHaveBeenCalledWith("u1", 60);
  });

  it("maps ok:false to SessionAuthorityError", async () => {
    sessions.validate.mockResolvedValue({ ok: false, error: { errorType: "session_not_found", status: 404, message: "nope" } });
    const { validateSession, SessionAuthorityError } = await loadClient();

    const error = await validateSession("s1").catch((e) => e);
    expect(error).toBeInstanceOf(SessionAuthorityError);
    expect(error).toMatchObject({ status: 404, errorType: "session_not_found", message: "nope" });
  });

  it("getAccountByIdentity returns the account on success", async () => {
    accounts.getByIdentity.mockResolvedValue({ ok: true, value: account });
    const { getAccountByIdentity } = await loadClient();

    await expect(getAccountByIdentity("yahoo", "p1")).resolves.toEqual({ account });
    expect(accounts.getByIdentity).toHaveBeenCalledWith("yahoo", "p1");
  });

  it("getAccountByIdentity returns null for account_not_found", async () => {
    accounts.getByIdentity.mockResolvedValue({ ok: false, error: { code: "account_not_found", message: "x" } });
    const { getAccountByIdentity } = await loadClient();

    await expect(getAccountByIdentity("yahoo", "p1")).resolves.toBeNull();
  });

  it("maps an account error code to SessionAuthorityError with its HTTP status", async () => {
    accounts.updateDisplayName.mockResolvedValue({ ok: false, error: { code: "account_unavailable", message: "gone" } });
    accounts.getByIdentity.mockResolvedValue({ ok: false, error: { code: "caller_not_allowed", message: "no" } });
    const { updateAccountDisplayName, getAccountByIdentity, SessionAuthorityError } = await loadClient();

    const unavailable = await updateAccountDisplayName("acc_1", "New").catch((e) => e);
    expect(unavailable).toBeInstanceOf(SessionAuthorityError);
    expect(unavailable).toMatchObject({ status: 409, errorType: "account_unavailable", message: "gone" });
    // Other failures of getAccountByIdentity are rethrown, not turned into null.
    await expect(getAccountByIdentity("yahoo", "p1")).rejects.toMatchObject({ status: 403, errorType: "caller_not_allowed" });
  });

  it("calls the matching Accounts methods", async () => {
    accounts.register.mockResolvedValue({ ok: true, value: account });
    accounts.updateDisplayName.mockResolvedValue({ ok: true, value: account });
    accounts.delete.mockResolvedValue({ ok: true, value: null });
    const { createAccount, updateAccountDisplayName, deleteAccount } = await loadClient();

    await createAccount("yahoo", "p1");
    await updateAccountDisplayName("acc_1", "New");
    await deleteAccount("acc_1");
    expect(accounts.register).toHaveBeenCalledWith("yahoo", "p1");
    expect(accounts.updateDisplayName).toHaveBeenCalledWith("acc_1", "New");
    expect(accounts.delete).toHaveBeenCalledWith("acc_1");
  });

  it("fails loudly when a binding is missing", async () => {
    delete workersEnv.SESSIONS;
    const { validateSession } = await loadClient();

    await expect(validateSession("s1")).rejects.toThrow("Missing Service Bindings");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("session-authority client outside Workers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("fails loudly instead of calling over HTTP", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { validateSession } = await loadClient();

    await expect(validateSession("s1")).rejects.toThrow("only reachable through Service Bindings");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sessions.validate).not.toHaveBeenCalled();
  });
});
