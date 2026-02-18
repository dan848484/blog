import { BadRequestError, HttpError, NotFoundError, UnauthorizedError, InternalServerError } from './errors';
import {
	type ApiResponse,
	type CreateSessionInput,
	type DebugSessionInput,
	type ErrorCode,
	type Env,
	type LogoutSessionInput,
	type SessionRecord,
	type ValidateSessionInput,
} from './types';
import { assertPost, getSessionStub, parseJson } from './utils';

export { SessionsDO } from './sessions-do';

const statusToErrorCode = (status: number): ErrorCode => {
	switch (status) {
		case 400:
			return 'BadRequestError';
		case 401:
			return 'UnauthorizedError';
		case 404:
			return 'NotFoundError';
		case 405:
			return 'MethodNotAllowedError';
		case 500:
			return 'InternalServerError';
		default:
			return 'InternalServerError';
	}
};

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		try {
			const url = new URL(request.url);

			if (url.pathname === '/session/create') {
				assertPost(request);
				const body = await parseJson<CreateSessionInput>(request);
				if (!body?.userId || typeof body.userId !== 'string') {
					throw new BadRequestError('userId is required');
				}
				if (!Number.isFinite(body.ttlSec) || body.ttlSec <= 0) {
					throw new BadRequestError('ttlSec must be a positive number');
				}

				// 1 session = 1 Durable Object instance
				const sessionId = crypto.randomUUID();
				const stub = getSessionStub(sessionId, env);

				const createRes = await stub.fetch('https://sessions/create', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(body),
				});
				if (!createRes.ok) {
					throw new HttpError(createRes.status, 'Failed to create session');
				}

				const payload = await createRes.json<ApiResponse<{ userId: string; exp: number }>>();
				if (!payload.ok) {
					throw new InternalServerError('Failed to create session');
				}

				const response = new Response(JSON.stringify({ ok: true, data: { sessionId, exp: payload.data.exp } }, null, 2), {
					status: 201,
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}

			if (url.pathname === '/session/validate') {
				assertPost(request);
				const body = await parseJson<ValidateSessionInput>(request);
				if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
					throw new BadRequestError('session_id is required');
				}

				const stub = getSessionStub(body.session_id, env);
				const validateRes = await stub.fetch('https://sessions/validate', { method: 'POST' });
				if (!validateRes.ok) {
					throw new UnauthorizedError('Invalid session');
				}

				const payload = await validateRes.json<ApiResponse<{ userId: string; exp: number }>>();
				if (!payload.ok) {
					throw new UnauthorizedError('Invalid session');
				}
				const response = new Response(JSON.stringify({ ok: true, data: { userId: payload.data.userId, exp: payload.data.exp } }, null, 2), {
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}

			if (url.pathname === '/session/logout') {
				assertPost(request);
				const body = await parseJson<LogoutSessionInput>(request);
				if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
					throw new BadRequestError('session_id is required');
				}

				const stub = getSessionStub(body.session_id, env);
				await stub.fetch('https://sessions/revoke', { method: 'POST' });

				const response = new Response(JSON.stringify({ ok: true, data: {} }, null, 2), {
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}

			if (url.pathname === '/session/debug') {
				assertPost(request);
				const body = await parseJson<DebugSessionInput>(request);
				if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
					throw new BadRequestError('session_id is required');
				}
				const stub = getSessionStub(body.session_id, env);
				const debugRes = await stub.fetch('https://sessions/debug', { method: 'POST' });
				if (!debugRes.ok) {
					switch (debugRes.status) {
						case 404:
							throw new NotFoundError('Session not found');
						default:
							throw new InternalServerError('Failed to fetch session debug info');
					}
				}
				const resBody = await debugRes.json<ApiResponse<{ session: SessionRecord }>>();
				if (!resBody.ok) {
					throw new InternalServerError('Failed to fetch session debug info');
				}
				const response = new Response(JSON.stringify({ ok: true, data: { session: resBody.data.session } }, null, 2), {
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}

			throw new NotFoundError('Unknown route');
		} catch (error) {
			if (error instanceof HttpError) {
				const code = statusToErrorCode(error.status);
				const response = new Response(JSON.stringify({ ok: false, error: { code } }, null, 2), {
					status: error.status,
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}
			const response = new Response(JSON.stringify({ ok: false, error: { code: 'InternalServerError' } }, null, 2), {
				status: 500,
				headers: { 'content-type': 'application/json; charset=utf-8' },
			});
			return response;
		}
	},
} satisfies ExportedHandler<Env>;
