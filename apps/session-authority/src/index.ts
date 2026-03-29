import { authenticateAndAuthorize } from './auth';
import { BadRequestError, HttpError, InternalServerError, NotFoundError, UnauthorizedError } from './errors';
import {
	type ApiFailure,
	type ApiSuccess,
	type CreateSessionInput,
	type DebugSessionInput,
	type Env,
	type LogoutSessionInput,
	type SessionRecord,
	type ValidateSessionInput,
	type RouteDefinition,
} from './types';
import { getSessionStub, parseJsonString, validatePostMethod } from './utils';

export { SessionsDO } from './sessions-do';

const createSession = async (_request: Request, env: Env, rawBody: string) => {
	const body = parseJsonString<CreateSessionInput>(rawBody);
	if (!body?.userId || typeof body.userId !== 'string') {
		throw new BadRequestError('userId is required', 'user_id_required');
	}
	if (!Number.isFinite(body.ttlSec) || body.ttlSec <= 0) {
		throw new BadRequestError('ttlSec must be a positive number', 'ttl_sec_invalid');
	}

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
	return new Response(JSON.stringify({ data: { sessionId, exp: payload.data.exp } }, null, 2), {
		status: 201,
		headers: { 'content-type': 'application/json; charset=utf-8' },
	});
};

const validateSession = async (_request: Request, env: Env, rawBody: string) => {
	const body = parseJsonString<ValidateSessionInput>(rawBody);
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
	return new Response(JSON.stringify({ data: { userId: payload.data.userId, exp: payload.data.exp } }, null, 2), {
		headers: { 'content-type': 'application/json; charset=utf-8' },
	});
};

const logoutSession = async (_request: Request, env: Env, rawBody: string) => {
	const body = parseJsonString<LogoutSessionInput>(rawBody);
	if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
		throw new BadRequestError('session_id is required', 'session_id_required');
	}

	const stub = getSessionStub(body.session_id, env);
	await stub.fetch('https://sessions/revoke', { method: 'POST' });

	return new Response(JSON.stringify({ data: {} }, null, 2), {
		headers: { 'content-type': 'application/json; charset=utf-8' },
	});
};

const debugSession = async (_request: Request, env: Env, rawBody: string) => {
	const body = parseJsonString<DebugSessionInput>(rawBody);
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
	return new Response(JSON.stringify({ data: { session: resBody.data.session } }, null, 2), {
		headers: { 'content-type': 'application/json; charset=utf-8' },
	});
};

const routes: Record<string, RouteDefinition> = {
	'/session/create': { handler: createSession },
	'/session/validate': { handler: validateSession },
	'/session/logout': { handler: logoutSession },
	'/session/debug': { handler: debugSession },
};

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		try {
			const url = new URL(request.url);
			const route = routes[url.pathname];

			if (!route) {
				throw new NotFoundError('Unknown route', 'unknown_route');
			}

			const methodError = validatePostMethod(request);
			if (methodError) {
				throw methodError;
			}

			const authContext = await authenticateAndAuthorize(request, env, url.pathname);
			return await route.handler(request, env, authContext.rawBody);
		} catch (error) {
			if (error instanceof SyntaxError) {
				return new Response(JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Invalid JSON body' } }, null, 2), {
					status: 400,
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
			}

			if (error instanceof HttpError) {
				return new Response(JSON.stringify({ error: { errorType: error.errorType, message: error.message } }, null, 2), {
					status: error.status,
					headers: { 'content-type': 'application/json; charset=utf-8' },
				});
			}

			return new Response(JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Internal server error' } }, null, 2), {
				status: 500,
				headers: { 'content-type': 'application/json; charset=utf-8' },
			});
		}
	},
} satisfies ExportedHandler<Env>;
