import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticateAndAuthorize } from '../../src/auth';
import type { SessionRecord } from '../../src/types';
import { OPS_TOOL_PRODUCTION_ALLOWED_ROUTES } from './test-auth-config';
import {
	createSession,
	createSignedHeaders,
	debugSession,
	deleteAccount,
	expectAccountPayload,
	expectError,
	get,
	getAccountByIdentity,
	getSessionStub,
	logoutSession,
	post,
	registerAccount,
	resetAccountsDb,
	updateAccount,
	validateSession,
} from './test-utils';

describe('session-authority integration', () => {
	beforeEach(async () => {
		await resetAccountsDb();
	});

	describe('server-to-server authentication', () => {
		it('returns 401 when auth headers are missing', async () => {
			const response = await post('/session/create', { userId: 'user-1', ttlSec: 60 }, {
				overrideHeaders: {
					'x-client-id': '',
					'x-timestamp': '',
					'x-signature': '',
				},
			});
			await expectError(response, 401, 'auth_headers_missing');
		});

		it('returns 401 for an unknown client', async () => {
			const response = await post('/session/create', { userId: 'user-1', ttlSec: 60 }, {
				overrideHeaders: {
					'x-client-id': 'unknown-client',
				},
			});
			await expectError(response, 401, 'auth_unknown_client');
		});

		it('returns 401 when the request body is tampered after signing', async () => {
			const response = await post('/session/create', { userId: 'user-1', ttlSec: 60 }, {
				overrideHeaders: {
					'x-signature': '00',
				},
			});
			await expectError(response, 401, 'auth_invalid_signature');
		});

		it('returns 401 when timestamp is outside the allowed window', async () => {
			const response = await post('/session/create', { userId: 'user-1', ttlSec: 60 }, {
				timestamp: '1',
			});
			await expectError(response, 401, 'auth_invalid_timestamp');
		});

		// The integration env lets ops-tool call every route, so these checks run authenticateAndAuthorize
		// against the production allow-list, the same way the Worker would.
		const productionEnv = () => ({
			...env,
			SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES: OPS_TOOL_PRODUCTION_ALLOWED_ROUTES.join(','),
		});
		const authenticateAs = async (method: string, pathname: string) => {
			const headers = await createSignedHeaders({ method, pathname, rawBody: '' });
			const request = new Request(`https://example.com${pathname}`, { method, headers });
			return authenticateAndAuthorize(request, productionEnv(), pathname, '');
		};

		it.each([
			['GET', '/accounts/yahoo/test-sub'],
			['POST', '/accounts'],
			['PUT', '/accounts/acc-1'],
			['DELETE', '/accounts/acc-1'],
		])('returns 403 when ops-tool calls %s %s under its production allow-list', async (method, pathname) => {
			await expect(authenticateAs(method, pathname)).rejects.toMatchObject({
				status: 403,
				errorType: 'auth_client_not_allowed',
			});
		});

		it.each([
			['POST', '/session/create'],
			['POST', '/session/validate'],
			['POST', '/session/logout'],
			['POST', '/session/debug'],
		])('allows ops-tool to call %s %s under its production allow-list', async (method, pathname) => {
			await expect(authenticateAs(method, pathname)).resolves.toMatchObject({ clientId: 'ops-tool' });
		});

		it('returns 401 when the client is unknown', async () => {
			const headers = await createSignedHeaders({ method: 'POST', pathname: '/session/create', rawBody: '{}' });
			const response = await SELF.fetch('https://example.com/session/create', {
				method: 'POST',
				headers: { ...headers, 'x-client-id': 'next-web' },
				body: '{}',
			});
			await expectError(response, 401, 'auth_unknown_client');
		});

		it('returns 401 when auth headers are missing for account lookup', async () => {
			const response = await get('/accounts/yahoo/test-sub', {
				overrideHeaders: {
					'x-client-id': '',
					'x-timestamp': '',
					'x-signature': '',
				},
			});
			await expectError(response, 401, 'auth_headers_missing');
		});

		it('allows ops-tool to call /session/debug', async () => {
			const { sessionId } = await createSession();
			const { response } = await debugSession(sessionId);
			expect(response.status).toBe(200);
		});
	});

	describe('replay protection', () => {
		const sendSignedValidate = async (sessionId: string, headers: Record<string, string>) => {
			return SELF.fetch('https://example.com/session/validate', {
				method: 'POST',
				headers,
				body: JSON.stringify({ session_id: sessionId }),
			});
		};

		const signValidate = async (sessionId: string, nonce?: string) => {
			return createSignedHeaders({
				method: 'POST',
				pathname: '/session/validate',
				rawBody: JSON.stringify({ session_id: sessionId }),
				nonce,
			});
		};

		it('rejects a replay of an identical signed request', async () => {
			const { sessionId } = await createSession();
			const headers = await signValidate(sessionId);

			const first = await sendSignedValidate(sessionId, headers);
			expect(first.status).toBe(200);

			const replay = await sendSignedValidate(sessionId, headers);
			await expectError(replay, 401, 'auth_replayed_request');
		});

		it('accepts identical requests in the same second when each has its own nonce', async () => {
			const { sessionId } = await createSession();
			const timestamp = Math.floor(Date.now() / 1000).toString();
			const rawBody = JSON.stringify({ session_id: sessionId });

			const responses = await Promise.all(
				[0, 1, 2].map(async () => {
					const headers = await createSignedHeaders({ method: 'POST', pathname: '/session/validate', rawBody, timestamp });
					return sendSignedValidate(sessionId, headers);
				}),
			);
			expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
		});

		it('returns 401 when the nonce header is missing', async () => {
			const { sessionId } = await createSession();
			const headers = await signValidate(sessionId);
			const response = await sendSignedValidate(sessionId, { ...headers, 'x-nonce': '' });
			await expectError(response, 401, 'auth_headers_missing');
		});

		it('returns 401 when the nonce has an invalid format', async () => {
			const { sessionId } = await createSession();
			const headers = await signValidate(sessionId, 'short');
			const response = await sendSignedValidate(sessionId, headers);
			await expectError(response, 401, 'auth_invalid_nonce');
		});

		it('returns 401 when the nonce is changed after signing', async () => {
			const { sessionId } = await createSession();
			const headers = await signValidate(sessionId);
			const response = await sendSignedValidate(sessionId, { ...headers, 'x-nonce': crypto.randomUUID() });
			await expectError(response, 401, 'auth_invalid_signature');
		});

		it('does not consume a nonce when the signature is invalid', async () => {
			const { sessionId } = await createSession();
			const headers = await signValidate(sessionId);

			const forged = await sendSignedValidate(sessionId, { ...headers, 'x-signature': '00' });
			await expectError(forged, 401, 'auth_invalid_signature');

			const legitimate = await sendSignedValidate(sessionId, headers);
			expect(legitimate.status).toBe(200);
		});

		it('forgets a used nonce once its alarm runs', async () => {
			const { sessionId } = await createSession();
			const nonce = crypto.randomUUID();
			const headers = await signValidate(sessionId, nonce);

			const first = await sendSignedValidate(sessionId, headers);
			expect(first.status).toBe(200);

			const stub = env.REPLAY_GUARD.get(env.REPLAY_GUARD.idFromName(`ops-tool:${nonce}`));
			const ran = await runDurableObjectAlarm(stub);
			expect(ran).toBe(true);

			const stored = await runInDurableObject(stub, async (_instance, state) => state.storage.list());
			expect(stored.size).toBe(0);
		});
	});

	describe('POST /session/create', () => {
		it('creates a session and returns sessionId and exp', async () => {
			const payload = await createSession();

			expect(payload.sessionId).not.toHaveLength(0);
			expect(payload.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
			const account = await env.ACCOUNTS_DB.prepare(`SELECT last_login_at FROM users WHERE public_id = ?`)
				.bind('user-1')
				.first<{ last_login_at: string | null }>();
			expect(account?.last_login_at).toEqual(expect.any(String));
		});

		it('returns 404 when account does not exist', async () => {
			const response = await post('/session/create', { userId: 'missing-account', ttlSec: 60 });
			await expectError(response, 404, 'account_not_found');
		});

		it('deletes the created session when last login update fails', async () => {
			const userId = 'last-login-update-failure';
			await env.ACCOUNTS_DB.prepare(`INSERT INTO users (public_id, state) VALUES (?, 'active')`).bind(userId).run();
			await env.ACCOUNTS_DB.prepare(
				`CREATE TRIGGER fail_last_login_update
				 BEFORE UPDATE OF last_login_at ON users
				 BEGIN
				     SELECT RAISE(FAIL, 'forced last login update failure');
				 END`,
			).run();

			const sessionId = crypto.randomUUID();
			const randomUuidSpy = vi.spyOn(crypto, 'randomUUID').mockReturnValue(sessionId);
			try {
				const response = await post('/session/create', { userId, ttlSec: 60 });
				await expectError(response, 500, 'account_last_login_update_failed');

				// The mocked UUID was also this request's nonce; restore it so the debug call signs with a fresh one.
				randomUuidSpy.mockRestore();
				const debug = await debugSession(sessionId);
				await expectError(debug.response, 404, 'session_not_found');
			} finally {
				randomUuidSpy.mockRestore();
				await env.ACCOUNTS_DB.prepare(`DROP TRIGGER IF EXISTS fail_last_login_update`).run();
			}
		});

		it('returns 400 when userId is missing', async () => {
			const response = await post('/session/create', { ttlSec: 60 });
			await expectError(response, 400, 'user_id_required');
		});

		it('returns 400 when userId is not a string', async () => {
			const response = await post('/session/create', { userId: 123, ttlSec: 60 });
			await expectError(response, 400, 'user_id_required');
		});

		it('returns 400 when ttlSec is missing', async () => {
			const response = await post('/session/create', { userId: 'user-1' });
			await expectError(response, 400, 'ttl_sec_invalid');
		});

		it('returns 400 when ttlSec is zero or less', async () => {
			const response = await post('/session/create', { userId: 'user-1', ttlSec: 0 });
			await expectError(response, 400, 'ttl_sec_invalid');
		});

		it('returns 400 when ttlSec is not numeric', async () => {
			const response = await post('/session/create', { userId: 'user-1', ttlSec: '60' });
			await expectError(response, 400, 'ttl_sec_invalid');
		});

		it('returns 405 for GET', async () => {
			const response = await get('/session/create');
			await expectError(response, 405, 'method_not_allowed');
		});
	});

	describe('POST /session/validate', () => {
		it('validates an existing session', async () => {
			const { sessionId } = await createSession({ userId: 'user-validate' });

			const { response, payload } = await validateSession(sessionId);

			expect(response.status).toBe(200);
			expect(payload).toEqual({
				data: {
					userId: 'user-validate',
					exp: expect.any(Number),
				},
			});
		});

		it('updates lastValidatedAt in debug output', async () => {
			const { sessionId } = await createSession();

			const firstDebug = await debugSession(sessionId);
			expect(firstDebug.response.status).toBe(200);
			if (!('data' in firstDebug.payload)) {
				throw new Error('Expected debug success response');
			}
			expect(firstDebug.payload.data.session.lastValidatedAt).toBeUndefined();

			const { response } = await validateSession(sessionId);
			expect(response.status).toBe(200);

			const secondDebug = await debugSession(sessionId);
			expect(secondDebug.response.status).toBe(200);
			if (!('data' in secondDebug.payload)) {
				throw new Error('Expected debug success response');
			}
			expect(secondDebug.payload.data.session.lastValidatedAt).toEqual(expect.any(Number));
		});

		it('returns 400 when session_id is missing', async () => {
			const response = await post('/session/validate', {});
			await expectError(response, 400, 'session_id_required');
		});

		it('returns 400 when session_id is empty', async () => {
			const response = await post('/session/validate', { session_id: '   ' });
			await expectError(response, 400, 'session_id_required');
		});

		it('returns 401 for unknown session', async () => {
			const response = await post('/session/validate', { session_id: crypto.randomUUID() });
			await expectError(response, 401, 'session_not_found');
		});

		it('returns 401 for revoked session', async () => {
			const { sessionId } = await createSession();
			const logout = await logoutSession(sessionId);
			expect(logout.response.status).toBe(200);

			const response = await post('/session/validate', { session_id: sessionId });
			await expectError(response, 401, 'session_revoked');
		});

		it('returns 401 after expiry alarm deletes the session', async () => {
			// Keep the alarm in the future so it cannot fire before the test triggers it.
			const { sessionId } = await createSession({ ttlSec: 3600 });
			const stub = getSessionStub(sessionId);
			await runInDurableObject(stub, async (_, state) => {
				const session = await state.storage.get<SessionRecord>('session');
				if (!session) {
					throw new Error('Expected session to exist before forcing expiry');
				}

				await state.storage.put('session', {
					...session,
					exp: Math.floor(Date.now() / 1000) - 1,
				});
			});
			const ran = await runDurableObjectAlarm(stub);
			expect(ran).toBe(true);

			const validateResponse = await post('/session/validate', { session_id: sessionId });
			await expectError(validateResponse, 401, 'session_not_found');

			const debugResponse = await post('/session/debug', { session_id: sessionId }, { clientId: 'ops-tool' });
			await expectError(debugResponse, 404, 'session_not_found');
		});

		it('returns 405 for GET', async () => {
			const response = await get('/session/validate');
			await expectError(response, 405, 'method_not_allowed');
		});
	});

	describe('POST /session/logout', () => {
		it('revokes an existing session and prevents future validation', async () => {
			const { sessionId } = await createSession();

			const logout = await logoutSession(sessionId);
			expect(logout.response.status).toBe(200);
			expect(logout.payload).toEqual({ data: {} });

			const debug = await debugSession(sessionId);
			expect(debug.response.status).toBe(200);
			if (!('data' in debug.payload)) {
				throw new Error('Expected debug success response');
			}
			expect(debug.payload.data.session.revoked).toBe(true);
			expect(debug.payload.data.session.revokedAt).toEqual(expect.any(Number));

			const validateResponse = await post('/session/validate', { session_id: sessionId });
			await expectError(validateResponse, 401, 'session_revoked');
		});

		it('returns 400 when session_id is missing', async () => {
			const response = await post('/session/logout', {});
			await expectError(response, 400, 'session_id_required');
		});

		it('returns 400 when session_id is empty', async () => {
			const response = await post('/session/logout', { session_id: ' ' });
			await expectError(response, 400, 'session_id_required');
		});

		it('returns success for an unknown session with current implementation', async () => {
			const { response, payload } = await logoutSession(crypto.randomUUID());
			expect(response.status).toBe(200);
			expect(payload).toEqual({ data: {} });
		});

		it('returns 405 for GET', async () => {
			const response = await get('/session/logout');
			await expectError(response, 405, 'method_not_allowed');
		});
	});

	describe('POST /session/debug', () => {
		it('returns the stored session record', async () => {
			const { sessionId } = await createSession({ userId: 'debug-user' });

			const { response, payload } = await debugSession(sessionId);

			expect(response.status).toBe(200);
			expect(payload).toEqual({
				data: {
					session: {
						userId: 'debug-user',
						exp: expect.any(Number),
						revoked: false,
						createdAt: expect.any(Number),
					},
				},
			});
		});

		it('reflects validate and logout state transitions', async () => {
			const { sessionId } = await createSession();

			await validateSession(sessionId);
			await logoutSession(sessionId);

			const { response, payload } = await debugSession(sessionId);
			expect(response.status).toBe(200);
			if (!('data' in payload)) {
				throw new Error('Expected debug success response');
			}
			expect(payload.data.session.lastValidatedAt).toEqual(expect.any(Number));
			expect(payload.data.session.revoked).toBe(true);
			expect(payload.data.session.revokedAt).toEqual(expect.any(Number));
		});

		it('returns 400 when session_id is missing', async () => {
			const response = await post('/session/debug', {}, { clientId: 'ops-tool' });
			await expectError(response, 400, 'session_id_required');
		});

		it('returns 400 when session_id is empty', async () => {
			const response = await post('/session/debug', { session_id: '' }, { clientId: 'ops-tool' });
			await expectError(response, 400, 'session_id_required');
		});

		it('returns 404 for unknown session', async () => {
			const response = await post('/session/debug', { session_id: crypto.randomUUID() }, { clientId: 'ops-tool' });
			await expectError(response, 404, 'session_not_found');
		});

		it('returns 405 for GET', async () => {
			const response = await get('/session/debug', { clientId: 'ops-tool' });
			await expectError(response, 405, 'method_not_allowed');
		});
	});

	describe('error logging', () => {
		const spyConsole = () => ({
			error: vi.spyOn(console, 'error').mockImplementation(() => {}),
			warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
		});

		it('logs 4xx HttpError as warn without console.error', async () => {
			const spies = spyConsole();
			try {
				await expectError(await post('/session/unknown', {}), 404, 'unknown_route');
				await expectError(await get('/session/debug?token=query-secret-123', { clientId: 'ops-tool' }), 405, 'method_not_allowed');
				await expectError(
					await post('/session/create', { userId: 'user-1', ttlSec: 60 }, { overrideHeaders: { 'x-signature': '00' } }),
					401,
					'auth_invalid_signature',
				);
				expect(spies.error).not.toHaveBeenCalled();
				expect(spies.warn).toHaveBeenCalledTimes(3);
				expect(spies.warn).toHaveBeenCalledWith('Request rejected', {
					method: 'POST',
					path: '/session/unknown',
					status: 404,
					errorType: 'unknown_route',
					message: 'Unknown route',
				});
				const logged = JSON.stringify(spies.warn.mock.calls);
				expect(logged).toContain('"path":"/session/debug"');
				expect(logged).not.toContain('query-secret-123');
				expect(logged).not.toContain('"00"');
				expect(logged).not.toMatch(/x-signature|x-client-id|cookie|authorization/i);
			} finally {
				spies.error.mockRestore();
				spies.warn.mockRestore();
			}
		});

		it('logs invalid JSON (400) as warn without console.error', async () => {
			const spies = spyConsole();
			try {
				const rawBody = '{not json';
				const headers = await createSignedHeaders({ method: 'POST', pathname: '/session/create', rawBody });
				const response = await SELF.fetch('https://example.com/session/create', { method: 'POST', headers, body: rawBody });
				expect(response.status).toBe(400);
				expect(spies.error).not.toHaveBeenCalled();
				expect(spies.warn).toHaveBeenCalledWith('Request rejected', {
					method: 'POST',
					path: '/session/create',
					status: 400,
					errorType: 'invalid_json_body',
					message: 'Invalid JSON body',
				});
				expect(JSON.stringify(spies.warn.mock.calls)).not.toContain('not json');
			} finally {
				spies.error.mockRestore();
				spies.warn.mockRestore();
			}
		});

		it('logs 5xx HttpError with console.error', async () => {
			const userId = 'error-logging-5xx';
			await env.ACCOUNTS_DB.prepare(`INSERT INTO users (public_id, state) VALUES (?, 'active')`).bind(userId).run();
			await env.ACCOUNTS_DB.prepare(
				`CREATE TRIGGER fail_last_login_update
				 BEFORE UPDATE OF last_login_at ON users
				 BEGIN
				     SELECT RAISE(FAIL, 'forced last login update failure');
				 END`,
			).run();
			const spies = spyConsole();
			try {
				await expectError(await post('/session/create', { userId, ttlSec: 60 }), 500, 'account_last_login_update_failed');
				// session.handler.ts logs its own strings; only index.ts passes the HttpError itself.
				expect(spies.error).toHaveBeenCalledWith(expect.objectContaining({ name: 'InternalServerError', status: 500 }));
				expect(spies.warn).not.toHaveBeenCalled();
			} finally {
				spies.error.mockRestore();
				spies.warn.mockRestore();
				await env.ACCOUNTS_DB.prepare(`DROP TRIGGER IF EXISTS fail_last_login_update`).run();
			}
		});

		it('logs console.error when SessionsDO fails with 5xx during validate (API still returns 401)', async () => {
			const { sessionId } = await createSession({ ttlSec: 3600 });
			const stub = getSessionStub(sessionId);
			await runInDurableObject(stub, async (_instance, state) => {
				vi.spyOn(state.storage, 'put').mockRejectedValue(new Error('forced storage failure'));
			});
			const spies = spyConsole();
			try {
				const { response, payload } = await validateSession(sessionId);
				expect(response.status).toBe(401);
				expect(payload).toMatchObject({ error: { errorType: 'internal_server_error' } });
				expect(spies.error).toHaveBeenCalledWith('Session DO validate failed', 500, 'internal_server_error');
			} finally {
				await runInDurableObject(stub, async (_instance, state) => {
					vi.mocked(state.storage.put).mockRestore();
				});
				spies.error.mockRestore();
				spies.warn.mockRestore();
			}
		});

		it('logs non-HttpError exceptions (500) with console.error', async () => {
			const userId = 'error-logging-unexpected';
			await env.ACCOUNTS_DB.prepare(`INSERT INTO users (public_id, state) VALUES (?, 'active')`).bind(userId).run();
			const rawBody = JSON.stringify({ userId, ttlSec: 60 });
			const headers = await createSignedHeaders({ method: 'POST', pathname: '/session/create', rawBody, nonce: 'error-logging-nonce' });
			const spies = spyConsole();
			const randomUuidSpy = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
				throw new Error('unexpected failure');
			});
			try {
				const response = await SELF.fetch('https://example.com/session/create', { method: 'POST', headers, body: rawBody });
				await expectError(response, 500, 'internal_server_error');
				expect(spies.error).toHaveBeenCalled();
			} finally {
				randomUuidSpy.mockRestore();
				spies.error.mockRestore();
				spies.warn.mockRestore();
			}
		});
	});

	describe('unknown routes', () => {
		it('returns 404 for unknown path', async () => {
			const response = await post('/session/unknown', {});
			await expectError(response, 404, 'unknown_route');
		});
	});

	describe('GET /accounts/:provider/:provider_user_id', () => {
		it('returns 404 for an unknown identity', async () => {
			const { response } = await getAccountByIdentity('yahoo', 'missing-sub');
			await expectError(response, 404, 'account_not_found');
		});

		it('returns the account for an existing identity', async () => {
			const created = await registerAccount({ provider: 'yahoo', provider_user_id: 'existing-sub' });
			expect(created.response.status).toBe(201);
			if (!('data' in created.payload)) {
				throw new Error('Expected account success response');
			}

			const { response, payload } = await getAccountByIdentity('yahoo', 'existing-sub');
			expect(response.status).toBe(200);
			if (!('data' in payload)) {
				throw new Error('Expected account success response');
			}
			expectAccountPayload(payload.data.account);
			expect(payload.data.account.accountId).toBe(created.payload.data.account.accountId);
			expect(payload.data.account.state).toBe('onboarding');
			expect(payload.data.account.displayName).toBeNull();
			expect(payload.data.account.lastLoginAt).toBeNull();
			const account = await env.ACCOUNTS_DB.prepare(`SELECT last_login_at FROM users WHERE public_id = ?`)
				.bind(payload.data.account.accountId)
				.first<{ last_login_at: string | null }>();
			expect(account?.last_login_at).toBeNull();
		});

		it('accepts the same signature regardless of query param order', async () => {
			await registerAccount({ provider: 'yahoo', provider_user_id: 'query-order-1' });

			const headers = await createSignedHeaders({
				method: 'GET',
				pathname: '/accounts/yahoo/query-order-1',
				search: '?foo=1&bar=2',
				rawBody: '',
			});

			// Wire order differs from the order used to compute the signature above;
			// canonicalization must make both resolve to the same signed request.
			const response = await SELF.fetch('https://example.com/accounts/yahoo/query-order-1?bar=2&foo=1', {
				method: 'GET',
				headers,
			});
			expect(response.status).toBe(200);
		});

		it('rejects a request whose query string was tampered with after signing', async () => {
			await registerAccount({ provider: 'yahoo', provider_user_id: 'query-tamper-1' });

			const headers = await createSignedHeaders({
				method: 'GET',
				pathname: '/accounts/yahoo/query-tamper-1',
				search: '?n=1',
				rawBody: '',
			});

			// Signature was computed for n=1; widening it to n=200 must invalidate it.
			const response = await SELF.fetch('https://example.com/accounts/yahoo/query-tamper-1?n=200', {
				method: 'GET',
				headers,
			});
			await expectError(response, 401, 'auth_invalid_signature');
		});
	});

	describe('POST /accounts', () => {
		it('creates a new onboarding account', async () => {
			const { response, payload } = await registerAccount({ provider: 'yahoo', provider_user_id: 'new-sub' });
			expect(response.status).toBe(201);
			if (!('data' in payload)) {
				throw new Error('Expected account success response');
			}
			expectAccountPayload(payload.data.account);
			expect(payload.data.account.state).toBe('onboarding');
			expect(payload.data.account.displayName).toBeNull();
			expect(payload.data.account.activatedAt).toBeNull();
			expect(payload.data.account.deletedAt).toBeNull();
			expect(payload.data.account.lastLoginAt).toBeNull();
		});

		it('returns the existing account on repeated registration', async () => {
			const first = await registerAccount({ provider: 'yahoo', provider_user_id: 'repeat-sub' });
			const second = await registerAccount({ provider: 'yahoo', provider_user_id: 'repeat-sub' });
			expect(second.response.status).toBe(201);
			if (!('data' in first.payload) || !('data' in second.payload)) {
				throw new Error('Expected account success response');
			}
			expect(second.payload.data.account.accountId).toBe(first.payload.data.account.accountId);
		});

		it('returns 400 when provider is missing', async () => {
			const response = await post('/accounts', { provider_user_id: 'missing-provider' });
			await expectError(response, 400, 'provider_required');
		});

		it('returns 400 when provider_user_id is missing', async () => {
			const response = await post('/accounts', { provider: 'yahoo' });
			await expectError(response, 400, 'provider_user_id_required');
		});
	});

	describe('PUT /accounts/:accountId', () => {
		it('updates display_name and transitions onboarding to active', async () => {
			const created = await registerAccount({ provider: 'yahoo', provider_user_id: 'update-sub' });
			if (!('data' in created.payload)) {
				throw new Error('Expected account success response');
			}

			const { response, payload } = await updateAccount(created.payload.data.account.accountId, {
				display_name: 'Dan',
			});
			expect(response.status).toBe(200);
			if (!('data' in payload)) {
				throw new Error('Expected account success response');
			}
			expect(payload.data.account.displayName).toBe('Dan');
			expect(payload.data.account.state).toBe('active');
			expect(payload.data.account.activatedAt).toEqual(expect.any(String));
		});

		it('returns 400 for blank display_name', async () => {
			const created = await registerAccount({ provider: 'yahoo', provider_user_id: 'blank-display-name' });
			if (!('data' in created.payload)) {
				throw new Error('Expected account success response');
			}

			const { response } = await updateAccount(created.payload.data.account.accountId, { display_name: '   ' });
			await expectError(response, 400, 'display_name_required');
		});

		it('returns 404 for an unknown account', async () => {
			const { response } = await updateAccount(crypto.randomUUID(), { display_name: 'Dan' });
			await expectError(response, 404, 'account_not_found');
		});

		it('rejects updates to deleted accounts', async () => {
			const created = await registerAccount({ provider: 'yahoo', provider_user_id: 'deleted-sub' });
			if (!('data' in created.payload)) {
				throw new Error('Expected account success response');
			}

			const deletion = await deleteAccount(created.payload.data.account.accountId);
			expect(deletion.response.status).toBe(200);

			const { response } = await updateAccount(created.payload.data.account.accountId, { display_name: 'Dan' });
			await expectError(response, 400, 'account_deleted');
		});
	});

	describe('DELETE /accounts/:accountId', () => {
		it('soft deletes an account', async () => {
			const created = await registerAccount({ provider: 'yahoo', provider_user_id: 'delete-sub' });
			if (!('data' in created.payload)) {
				throw new Error('Expected account success response');
			}

			const deletion = await deleteAccount(created.payload.data.account.accountId);
			expect(deletion.response.status).toBe(200);
			expect(deletion.payload).toEqual({ data: {} });

			const lookup = await getAccountByIdentity('yahoo', 'delete-sub');
			expect(lookup.response.status).toBe(200);
			if (!('data' in lookup.payload)) {
				throw new Error('Expected account success response');
			}
			expect(lookup.payload.data.account.state).toBe('deleted');
			expect(lookup.payload.data.account.deletedAt).toEqual(expect.any(String));
		});

		it('is idempotent for already deleted accounts', async () => {
			const created = await registerAccount({ provider: 'yahoo', provider_user_id: 'idempotent-delete-sub' });
			if (!('data' in created.payload)) {
				throw new Error('Expected account success response');
			}

			const first = await deleteAccount(created.payload.data.account.accountId);
			const second = await deleteAccount(created.payload.data.account.accountId);
			expect(first.response.status).toBe(200);
			expect(second.response.status).toBe(200);
		});

		it('returns 404 for an unknown account', async () => {
			const { response } = await deleteAccount(crypto.randomUUID());
			await expectError(response, 404, 'account_not_found');
		});
	});

});
