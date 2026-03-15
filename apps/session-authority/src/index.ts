import { BadRequestError, HttpError, NotFoundError, UnauthorizedError, InternalServerError } from './errors';
import {
	type ApiFailure,
	type ApiSuccess,
	type CreateSessionInput,
	type DebugSessionInput,
	type Env,
	type LogoutSessionInput,
	type SessionRecord,
	type ValidateSessionInput,
} from './types';
import { assertPost, getSessionStub, parseJson } from './utils';

export { SessionsDO } from './sessions-do';

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		try {
			const url = new URL(request.url);

			if (url.pathname === '/session/create') {
				assertPost(request);
				const body = await parseJson<CreateSessionInput>(request);
				if (!body?.userId || typeof body.userId !== 'string') {
					throw new BadRequestError('userId is required', 'user_id_required');
				}
				if (!Number.isFinite(body.ttlSec) || body.ttlSec <= 0) {
					throw new BadRequestError('ttlSec must be a positive number', 'ttl_sec_invalid');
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
					throw new HttpError(createRes.status, 'Failed to create session', 'session_creation_failed');
				}

				const payload = await createRes.json<ApiSuccess<{ userId: string; exp: number }>>();

				const response = new Response(JSON.stringify({ data: { sessionId, exp: payload.data.exp } }, null, 2), {
					status: 201,
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}

			if (url.pathname === '/session/validate') {
				assertPost(request);
				const body = await parseJson<ValidateSessionInput>(request);
				if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
					throw new BadRequestError('session_id is required', 'session_id_required');
				}

				const stub = getSessionStub(body.session_id, env);
				const validateRes = await stub.fetch('https://sessions/validate', { method: 'POST' });
				if (!validateRes.ok) {
					const validateError = await validateRes.json<ApiFailure>();
					throw new UnauthorizedError(validateError.error.message ?? 'Invalid session', validateError.error.errorType);
				}

				const payload = await validateRes.json<ApiSuccess<{ userId: string; exp: number }>>();
				const response = new Response(JSON.stringify({ data: { userId: payload.data.userId, exp: payload.data.exp } }, null, 2), {
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}

			if (url.pathname === '/session/logout') {
				assertPost(request);
				const body = await parseJson<LogoutSessionInput>(request);
				if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
					throw new BadRequestError('session_id is required', 'session_id_required');
				}

				const stub = getSessionStub(body.session_id, env);
				await stub.fetch('https://sessions/revoke', { method: 'POST' });

				const response = new Response(JSON.stringify({ data: {} }, null, 2), {
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}

			if (url.pathname === '/session/debug') {
				assertPost(request);
				const body = await parseJson<DebugSessionInput>(request);
				if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
					throw new BadRequestError('session_id is required', 'session_id_required');
				}
				const stub = getSessionStub(body.session_id, env);
				const debugRes = await stub.fetch('https://sessions/debug', { method: 'POST' });
				if (!debugRes.ok) {
					switch (debugRes.status) {
						case 404:
							throw new NotFoundError('Session not found', 'session_not_found');
						default:
							throw new InternalServerError('Failed to fetch session debug info', 'session_debug_fetch_failed');
					}
				}
				const resBody = await debugRes.json<ApiSuccess<{ session: SessionRecord }>>();
				const response = new Response(JSON.stringify({ data: { session: resBody.data.session } }, null, 2), {
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
				return response;
			}

			throw new NotFoundError('Unknown route', 'unknown_route');
		} catch (error) {
			if (error instanceof HttpError) {
				const response = new Response(
					JSON.stringify({ error: { errorType: error.errorType, message: error.message } }, null, 2),
					{
					status: error.status,
					headers: { 'content-type': 'application/json; charset=utf-8' },
					}
				);
				return response;
			}
			const response = new Response(
				JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Internal server error' } }, null, 2),
				{
				status: 500,
				headers: { 'content-type': 'application/json; charset=utf-8' },
				}
			);
			return response;
		}
	},
} satisfies ExportedHandler<Env>;
