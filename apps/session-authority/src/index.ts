import { getAccountByIdentity, registerAccount, softDeleteAccount, updateAccountDisplayName } from './accounts';
import { authenticateAndAuthorize } from './auth';
import { BadRequestError, HttpError, InternalServerError, NotFoundError, UnauthorizedError } from './errors';
import {
	type ApiFailure,
	type ApiSuccess,
	type CreateSessionInput,
	type DebugSessionInput,
	type DeleteAccountResponse,
	type Env,
	type GetAccountResponse,
	type LogoutSessionInput,
	type RegisterAccountInput,
	type RegisterAccountResponse,
	type RouteDefinition,
	type RouteParams,
	type SessionRecord,
	type UpdateAccountInput,
	type UpdateAccountResponse,
	type ValidateSessionInput,
} from './types';
import { getSessionStub, parseJsonString, validateMethod } from './utils';

export { SessionsDO } from './sessions-do';

const jsonHeaders = { 'content-type': 'application/json; charset=utf-8' };

const createSession = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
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
		headers: jsonHeaders,
	});
};

const validateSession = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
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
		headers: jsonHeaders,
	});
};

const logoutSession = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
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

const debugSession = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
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

const getAccount = async (_request: Request, env: Env, _rawBody: string, params: RouteParams) => {
	if (!params.provider || params.provider.trim().length === 0) {
		throw new BadRequestError('provider is required', 'provider_required');
	}
	if (!params.providerUserId || params.providerUserId.trim().length === 0) {
		throw new BadRequestError('provider_user_id is required', 'provider_user_id_required');
	}

	const account = await getAccountByIdentity(env, params.provider, params.providerUserId);
	return new Response(JSON.stringify({ data: { account } } satisfies GetAccountResponse, null, 2), {
		headers: jsonHeaders,
	});
};

const createAccount = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
	const body = parseJsonString<RegisterAccountInput>(rawBody);
	if (!body?.provider || typeof body.provider !== 'string' || body.provider.trim().length === 0) {
		throw new BadRequestError('provider is required', 'provider_required');
	}
	if (!body?.provider_user_id || typeof body.provider_user_id !== 'string' || body.provider_user_id.trim().length === 0) {
		throw new BadRequestError('provider_user_id is required', 'provider_user_id_required');
	}

	const account = await registerAccount(env, body.provider.trim(), body.provider_user_id.trim());
	return new Response(JSON.stringify({ data: { account } } satisfies RegisterAccountResponse, null, 2), {
		status: 201,
		headers: jsonHeaders,
	});
};

const updateAccount = async (_request: Request, env: Env, rawBody: string, params: RouteParams) => {
	if (!params.accountId || params.accountId.trim().length === 0) {
		throw new BadRequestError('accountId is required', 'account_id_required');
	}

	const body = parseJsonString<UpdateAccountInput>(rawBody);
	if (!body?.display_name || typeof body.display_name !== 'string' || body.display_name.trim().length === 0) {
		throw new BadRequestError('display_name is required', 'display_name_required');
	}

	const account = await updateAccountDisplayName(env, params.accountId, body.display_name);
	return new Response(JSON.stringify({ data: { account } } satisfies UpdateAccountResponse, null, 2), {
		headers: jsonHeaders,
	});
};

const deleteAccount = async (_request: Request, env: Env, _rawBody: string, params: RouteParams) => {
	if (!params.accountId || params.accountId.trim().length === 0) {
		throw new BadRequestError('accountId is required', 'account_id_required');
	}

	await softDeleteAccount(env, params.accountId);
	return new Response(JSON.stringify({ data: {} } satisfies DeleteAccountResponse, null, 2), {
		headers: jsonHeaders,
	});
};

const sessionRoutes: Record<string, RouteDefinition> = {
	'/session/create': { method: 'POST', handler: createSession },
	'/session/validate': { method: 'POST', handler: validateSession },
	'/session/logout': { method: 'POST', handler: logoutSession },
	'/session/debug': { method: 'POST', handler: debugSession },
};

const decodePathSegment = (segment: string) => decodeURIComponent(segment);

const resolveAccountRoute = (pathname: string, method: string): RouteDefinition | null => {
	if (pathname === '/accounts') {
		return method === 'POST' ? { method: 'POST', handler: createAccount } : null;
	}

	const segments = pathname.split('/').filter((segment) => segment.length > 0).map(decodePathSegment);
	if (segments[0] !== 'accounts') {
		return null;
	}

	if (segments.length === 3 && method === 'GET') {
		return {
			method: 'GET',
			handler: getAccount,
			params: {
				provider: segments[1],
				providerUserId: segments[2],
			},
		};
	}

	if (segments.length === 2 && method === 'PUT') {
		return {
			method: 'PUT',
			handler: updateAccount,
			params: {
				accountId: segments[1],
			},
		};
	}

	if (segments.length === 2 && method === 'DELETE') {
		return {
			method: 'DELETE',
			handler: deleteAccount,
			params: {
				accountId: segments[1],
			},
		};
	}

	return null;
};

const resolveRoute = (pathname: string, method: string): RouteDefinition | null => {
	const sessionRoute = sessionRoutes[pathname];
	if (sessionRoute && sessionRoute.method === method) {
		return sessionRoute;
	}

	if (sessionRoute) {
		return {
			...sessionRoute,
		};
	}

	const accountRoute = resolveAccountRoute(pathname, method);
	if (accountRoute) {
		return accountRoute;
	}

	const accountSegments = pathname.split('/').filter((segment) => segment.length > 0);
	if (pathname === '/accounts' || accountSegments[0] === 'accounts') {
		if (pathname === '/accounts') {
			return { method: 'POST', handler: createAccount };
		}
		if (accountSegments.length === 3) {
			return { method: 'GET', handler: getAccount };
		}
		if (accountSegments.length === 2) {
			return method === 'DELETE'
				? { method: 'DELETE', handler: deleteAccount }
				: { method: 'PUT', handler: updateAccount };
		}
	}

	return null;
};

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		try {
			const url = new URL(request.url);
			const route = resolveRoute(url.pathname, request.method);

			if (!route) {
				throw new NotFoundError('Unknown route', 'unknown_route');
			}

			const methodError = validateMethod(request, route.method);
			if (methodError) {
				throw methodError;
			}

			const authContext = await authenticateAndAuthorize(request, env, url.pathname);
			return await route.handler(request, env, authContext.rawBody, route.params ?? {});
		} catch (error) {
			if (error instanceof SyntaxError) {
				return new Response(JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Invalid JSON body' } }, null, 2), {
					status: 400,
					headers: jsonHeaders,
				});
			}

			if (error instanceof HttpError) {
				return new Response(JSON.stringify({ error: { errorType: error.errorType, message: error.message } }, null, 2), {
					status: error.status,
					headers: jsonHeaders,
				});
			}

			return new Response(JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Internal server error' } }, null, 2), {
				status: 500,
				headers: jsonHeaders,
			});
		}
	},
} satisfies ExportedHandler<Env>;
