import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

type ErrorCode =
	| 'BadRequestError'
	| 'UnauthorizedError'
	| 'NotFoundError'
	| 'MethodNotAllowedError'
	| 'InternalServerError';

interface SessionRecord {
	userId: string;
	exp: number;
	revoked: boolean;
	createdAt: number;
	lastValidatedAt?: number;
	revokedAt?: number;
}

interface ApiSuccess<T> {
	data: T;
}

interface ApiFailure {
	error: {
		errorCode: ErrorCode;
		message?: string;
	};
}

type CreateSessionResponse = ApiSuccess<{ sessionId: string; exp: number }> | ApiFailure;
type ValidateSessionResponse = ApiSuccess<{ userId: string; exp: number }> | ApiFailure;
type LogoutSessionResponse = ApiSuccess<Record<string, never>> | ApiFailure;
type DebugSessionResponse = ApiSuccess<{ session: SessionRecord }> | ApiFailure;

const jsonHeaders = { 'content-type': 'application/json' };

const postJson = async <T>(pathname: string, body: unknown) => {
	return SELF.fetch(`https://example.com${pathname}`, {
		method: 'POST',
		headers: jsonHeaders,
		body: JSON.stringify(body),
	});
};

const getRequest = async (pathname: string) => {
	return SELF.fetch(`https://example.com${pathname}`, {
		method: 'GET',
	});
};

const expectError = async (response: Response, status: number, errorCode: ErrorCode) => {
	expect(response.status).toBe(status);
	const payload = (await response.json()) as ApiFailure;
	expect(payload).toEqual({
		error: {
			errorCode,
		},
	});
};

const createSession = async (overrides?: Partial<{ userId: string; ttlSec: number }>) => {
	const response = await postJson<CreateSessionResponse>('/session/create', {
		userId: 'user-1',
		ttlSec: 60,
		...overrides,
	});

	expect(response.status).toBe(201);
	const payload = (await response.json()) as ApiSuccess<{ sessionId: string; exp: number }>;
	expect(payload.data.sessionId).toEqual(expect.any(String));
	expect(payload.data.exp).toEqual(expect.any(Number));

	return payload.data;
};

const validateSession = async (sessionId: string) => {
	const response = await postJson<ValidateSessionResponse>('/session/validate', {
		session_id: sessionId,
	});
	return {
		response,
		payload: (await response.json()) as ValidateSessionResponse,
	};
};

const logoutSession = async (sessionId: string) => {
	const response = await postJson<LogoutSessionResponse>('/session/logout', {
		session_id: sessionId,
	});
	return {
		response,
		payload: (await response.json()) as LogoutSessionResponse,
	};
};

const debugSession = async (sessionId: string) => {
	const response = await postJson<DebugSessionResponse>('/session/debug', {
		session_id: sessionId,
	});
	return {
		response,
		payload: (await response.json()) as DebugSessionResponse,
	};
};

const getSessionStub = (sessionId: string) => {
	const id = env.SESSIONS.idFromName(sessionId);
	return env.SESSIONS.get(id);
};

describe('session-authority integration', () => {
	describe('POST /session/create', () => {
		it('creates a session and returns sessionId and exp', async () => {
			const payload = await createSession();

			expect(payload.sessionId).not.toHaveLength(0);
			expect(payload.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
		});

		it('returns 400 when userId is missing', async () => {
			const response = await postJson('/session/create', { ttlSec: 60 });
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 400 when userId is not a string', async () => {
			const response = await postJson('/session/create', { userId: 123, ttlSec: 60 });
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 400 when ttlSec is missing', async () => {
			const response = await postJson('/session/create', { userId: 'user-1' });
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 400 when ttlSec is zero or less', async () => {
			const response = await postJson('/session/create', { userId: 'user-1', ttlSec: 0 });
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 400 when ttlSec is not numeric', async () => {
			const response = await postJson('/session/create', { userId: 'user-1', ttlSec: '60' });
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 405 for GET', async () => {
			const response = await getRequest('/session/create');
			await expectError(response, 405, 'MethodNotAllowedError');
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
			const response = await postJson('/session/validate', {});
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 400 when session_id is empty', async () => {
			const response = await postJson('/session/validate', { session_id: '   ' });
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 401 for unknown session', async () => {
			const response = await postJson('/session/validate', { session_id: crypto.randomUUID() });
			await expectError(response, 401, 'UnauthorizedError');
		});

		it('returns 401 for revoked session', async () => {
			const { sessionId } = await createSession();
			const logout = await logoutSession(sessionId);
			expect(logout.response.status).toBe(200);

			const response = await postJson('/session/validate', { session_id: sessionId });
			await expectError(response, 401, 'UnauthorizedError');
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

			const validateResponse = await postJson('/session/validate', { session_id: sessionId });
			await expectError(validateResponse, 401, 'UnauthorizedError');

			const debugResponse = await postJson('/session/debug', { session_id: sessionId });
			await expectError(debugResponse, 404, 'NotFoundError');
		});

		it('returns 405 for GET', async () => {
			const response = await getRequest('/session/validate');
			await expectError(response, 405, 'MethodNotAllowedError');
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

			const validateResponse = await postJson('/session/validate', { session_id: sessionId });
			await expectError(validateResponse, 401, 'UnauthorizedError');
		});

		it('returns 400 when session_id is missing', async () => {
			const response = await postJson('/session/logout', {});
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 400 when session_id is empty', async () => {
			const response = await postJson('/session/logout', { session_id: ' ' });
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns success for an unknown session with current implementation', async () => {
			const { response, payload } = await logoutSession(crypto.randomUUID());
			expect(response.status).toBe(200);
			expect(payload).toEqual({ data: {} });
		});

		it('returns 405 for GET', async () => {
			const response = await getRequest('/session/logout');
			await expectError(response, 405, 'MethodNotAllowedError');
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
			const response = await postJson('/session/debug', {});
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 400 when session_id is empty', async () => {
			const response = await postJson('/session/debug', { session_id: '' });
			await expectError(response, 400, 'BadRequestError');
		});

		it('returns 404 for unknown session', async () => {
			const response = await postJson('/session/debug', { session_id: crypto.randomUUID() });
			await expectError(response, 404, 'NotFoundError');
		});

		it('returns 405 for GET', async () => {
			const response = await getRequest('/session/debug');
			await expectError(response, 405, 'MethodNotAllowedError');
		});
	});

	describe('unknown routes', () => {
		it('returns 404 for unknown path', async () => {
			const response = await postJson('/session/unknown', {});
			await expectError(response, 404, 'NotFoundError');
		});
	});
});
