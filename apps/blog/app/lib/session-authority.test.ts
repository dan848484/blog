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

  it("returns the data of a successful RPC call without using HMAC fetch", async () => {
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
    accounts.getByIdentity.mockResolvedValue({ ok: true, data: { account } });
    const { getAccountByIdentity } = await loadClient();

    await expect(getAccountByIdentity("yahoo", "p1")).resolves.toEqual({ account });
    expect(accounts.getByIdentity).toHaveBeenCalledWith("yahoo", "p1");
  });

  it("getAccountByIdentity returns null for 404 account_not_found", async () => {
    accounts.getByIdentity.mockResolvedValue({ ok: false, error: { errorType: "account_not_found", status: 404, message: "x" } });
    const { getAccountByIdentity } = await loadClient();

    await expect(getAccountByIdentity("yahoo", "p1")).resolves.toBeNull();
  });

  it("getAccountByIdentity rethrows other failures", async () => {
    accounts.getByIdentity.mockResolvedValue({ ok: false, error: { errorType: "internal_server_error", status: 500, message: "x" } });
    const { getAccountByIdentity, SessionAuthorityError } = await loadClient();

    await expect(getAccountByIdentity("yahoo", "p1")).rejects.toBeInstanceOf(SessionAuthorityError);
  });

  it("calls the matching Accounts methods", async () => {
    accounts.register.mockResolvedValue({ ok: true, data: { account } });
    accounts.updateDisplayName.mockResolvedValue({ ok: true, data: { account } });
    accounts.delete.mockResolvedValue({ ok: true, data: {} });
    const { createAccount, updateAccountDisplayName, deleteAccount } = await loadClient();

    await createAccount("yahoo", "p1");
    await updateAccountDisplayName("acc_1", "New");
    await deleteAccount("acc_1");
    expect(accounts.register).toHaveBeenCalledWith("yahoo", "p1");
    expect(accounts.updateDisplayName).toHaveBeenCalledWith("acc_1", "New");
    expect(accounts.delete).toHaveBeenCalledWith("acc_1");
  });

  it("fails loudly, not via HMAC, when a binding is missing", async () => {
    delete workersEnv.SESSIONS;
    const { validateSession } = await loadClient();

    await expect(validateSession("s1")).rejects.toThrow("Missing session-authority Service Bindings");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("session-authority client outside Workers (Vercel)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("uses the HMAC-signed HTTP API", async () => {
    vi.stubEnv("SESSION_AUTHORITY_ORIGIN", "https://sa.example");
    vi.stubEnv("SESSION_AUTHORITY_CLIENT_ID", "next-web");
    vi.stubEnv("SESSION_AUTHORITY_CLIENT_SECRET", "secret");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { userId: "u1", exp: 1 } })));
    vi.stubGlobal("fetch", fetchMock);
    const { validateSession } = await loadClient();

    await expect(validateSession("s1")).resolves.toEqual({ userId: "u1", exp: 1 });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://sa.example/session/validate");
    expect(init.headers["x-client-id"]).toBe("next-web");
    expect(init.headers["x-signature"]).toMatch(/^[0-9a-f]{64}$/);
    expect(sessions.validate).not.toHaveBeenCalled();
  });
});
