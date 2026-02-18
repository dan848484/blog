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
import { assertPost, buildSessionCookie, clearSessionCookie, getSessionStub, json, parseJson } from './utils';

export { SessionsDO } from './sessions-do';

const isErrorCode = (code: string): code is ErrorCode =>
	code === 'BadRequestError' ||
	code === 'UnauthorizedError' ||
	code === 'NotFoundError' ||
	code === 'MethodNotAllowedError' ||
	code === 'InternalServerError';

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
				const cookie = buildSessionCookie(sessionId, body.ttlSec);

				return json({ ok: true, data: { sessionId, exp: payload.data.exp } }, { status: 201, headers: { 'set-cookie': cookie } });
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
				return json({ ok: true, data: { userId: payload.data.userId, exp: payload.data.exp } });
			}

			if (url.pathname === '/session/logout') {
				assertPost(request);
				const body = await parseJson<LogoutSessionInput>(request);
				if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
					throw new BadRequestError('session_id is required');
				}

				const stub = getSessionStub(body.session_id, env);
				await stub.fetch('https://sessions/revoke', { method: 'POST' });

				return json({ ok: true, data: {} }, { headers: { 'set-cookie': clearSessionCookie() } });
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
				return json({ ok: true, data: { session: resBody.data.session } });
			}

			throw new NotFoundError('Unknown route');
		} catch (error) {
			if (error instanceof HttpError) {
				const code = isErrorCode(error.name) ? error.name : 'InternalServerError';
				return json({ ok: false, error: { code } }, { status: error.status });
			}
			return json({ ok: false, error: { code: 'InternalServerError' } }, { status: 500 });
		}
	},
} satisfies ExportedHandler<Env>;
