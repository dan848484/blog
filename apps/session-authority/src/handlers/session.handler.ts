import { BadRequestError, ForbiddenError, HttpError, InternalServerError, NotFoundError, UnauthorizedError } from '../errors';
import { type ApiFailure, type ApiSuccess, type CreateSessionInput, type DebugSessionInput, type Env, type LogoutSessionInput, type RouteParams, type SessionRecord, type ValidateSessionInput } from '../types';
import { getSessionStub, parseJsonString } from '../utils';
import { jsonHeaders } from './shared';

export const createSessionHandler = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
	const body = parseJsonString<CreateSessionInput>(rawBody);
	if (!body?.userId || typeof body.userId !== 'string') {
		throw new BadRequestError('userId is required', 'user_id_required');
	}
	if (!Number.isFinite(body.ttlSec) || body.ttlSec <= 0) {
		throw new BadRequestError('ttlSec must be a positive number', 'ttl_sec_invalid');
	}

	// The account Worker checks that the account exists and is usable, then records the login.
	// An RPC that throws (account Worker or D1 down) is not caught here: index.ts logs it and answers 500.
	const login = await env.ACCOUNTS.recordLogin(body.userId);
	if (!login.ok) {
		switch (login.error.code) {
			case 'account_not_found':
				throw new NotFoundError('Account not found', 'account_not_found');
			case 'account_unavailable':
				throw new ForbiddenError('Account is not available', 'account_unavailable');
			case 'invalid_argument':
				throw new BadRequestError('userId is required', 'user_id_required');
			default:
				// caller_not_allowed means the ACCOUNTS binding is misconfigured: a bug, not a client error.
				console.error('Account Worker rejected recordLogin', login.error.code);
				throw new InternalServerError('Failed to record login', 'internal_server_error');
		}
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
		headers: jsonHeaders,
	});
};

export const validateSessionHandler = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
	const body = parseJsonString<ValidateSessionInput>(rawBody);
	if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
		throw new BadRequestError('session_id is required', 'session_id_required');
	}

	const stub = getSessionStub(body.session_id, env);
	const validateRes = await stub.fetch('https://sessions/validate', { method: 'POST' });
	if (!validateRes.ok) {
		const validateError = await validateRes.json<ApiFailure>();
		if (validateRes.status >= 500) {
			// The API still answers 401, so index.ts only sees a 4xx; log the real failure here.
			console.error('Session DO validate failed', validateRes.status, validateError.error.errorType);
		}
		throw new UnauthorizedError(validateError.error.message ?? 'Invalid session', validateError.error.errorType);
	}

	const payload = await validateRes.json<ApiSuccess<{ userId: string; exp: number }>>();

	// A session is only as good as its account: a deleted, suspended or hard-deleted account ends all its sessions.
	// Fail closed: if the account Worker throws, the error is not caught here and validation does not succeed.
	const usable = await env.ACCOUNTS.checkUsable(payload.data.userId);
	if (!usable.ok) {
		switch (usable.error.code) {
			case 'account_not_found':
				throw new UnauthorizedError('Account not found', 'account_not_found');
			case 'account_unavailable':
				throw new UnauthorizedError('Account is not available', 'account_unavailable');
			default:
				// invalid_argument / caller_not_allowed: a bug or a misconfigured binding, not the user's fault.
				console.error('Account Worker rejected checkUsable', usable.error.code);
				throw new InternalServerError('Failed to check account', 'internal_server_error');
		}
	}

	return new Response(JSON.stringify({ data: { userId: payload.data.userId, exp: payload.data.exp } }, null, 2), {
		headers: jsonHeaders,
	});
};

export const logoutSessionHandler = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
	const body = parseJsonString<LogoutSessionInput>(rawBody);
	if (!body?.session_id || typeof body.session_id !== 'string' || body.session_id.trim().length === 0) {
		throw new BadRequestError('session_id is required', 'session_id_required');
	}

	const stub = getSessionStub(body.session_id, env);
	await stub.fetch('https://sessions/revoke', { method: 'POST' });

	return new Response(JSON.stringify({ data: {} }, null, 2), {
		headers: jsonHeaders,
	});
};

export const debugSessionHandler = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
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
		headers: jsonHeaders,
	});
};
