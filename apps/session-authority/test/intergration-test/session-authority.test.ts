import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../src/types';
import { createSession, debugSession, expectError, get, getSessionStub, logoutSession, post, validateSession } from './test-utils';

describe('session-authority integration', () => {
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

		it('returns 403 when next-web calls /session/debug', async () => {
			const response = await post('/session/debug', { session_id: crypto.randomUUID() }, {
				clientId: 'next-web',
			});
			await expectError(response, 403, 'auth_client_not_allowed');
		});

		it('allows ops-tool to call /session/debug', async () => {
			const { sessionId } = await createSession();
			const { response } = await debugSession(sessionId);
			expect(response.status).toBe(200);
		});
	});

	describe('POST /session/create', () => {
		it('creates a session and returns sessionId and exp', async () => {
			const payload = await createSession();

			expect(payload.sessionId).not.toHaveLength(0);
			expect(payload.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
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
			const { sessionId } = await createSession({ ttlSec: 1 });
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

	describe('unknown routes', () => {
		it('returns 404 for unknown path', async () => {
			const response = await post('/session/unknown', {});
			await expectError(response, 404, 'unknown_route');
		});
	});
});
