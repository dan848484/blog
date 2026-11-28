import { ensureAccountExists, updateAccountLastLoginAt } from '../domain/accounts.service';
import { BadRequestError, HttpError, InternalServerError, NotFoundError, UnauthorizedError } from '../errors';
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
	await ensureAccountExists(env, body.userId);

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
	try {
		await updateAccountLastLoginAt(env, body.userId);
	} catch (error) {
		try {
			const deleteRes = await stub.fetch('https://sessions/delete', { method: 'POST' });
			if (!deleteRes.ok) {
				console.error('Failed to delete session after last login update failure', await deleteRes.text());
			}
		} catch (deleteError) {
			console.error('Failed to delete session after last login update failure', deleteError);
		}

		console.error('Failed to update account last login time', error);
		throw new InternalServerError('Failed to update account last login time', 'account_last_login_update_failed');
	}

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
