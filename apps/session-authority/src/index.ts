import { authenticateAndAuthorize } from './auth';
import { HttpError, NotFoundError } from './errors';
import {
	createAccountHandler,
	deleteAccountHandler,
	getAccountHandler,
	updateAccountHandler,
} from './handlers/account.handler';
import { jsonHeaders } from './handlers/shared';
import { createSessionHandler, debugSessionHandler, logoutSessionHandler, validateSessionHandler } from './handlers/session.handler';
import type { Env, RouteDefinition } from './types';
import { validateMethod } from './utils';

export { ReplayGuardDO } from './replay-guard-do';
export { SessionsDO } from './sessions-do';
export { Accounts, Sessions } from './rpc';

const decodePathSegment = (segment: string) => decodeURIComponent(segment);

const resolveSessionRoute = (pathname: string, _method: string): RouteDefinition | null => {
	switch (pathname) {
		case '/session/create':
			return { method: 'POST', handler: createSessionHandler };
		case '/session/validate':
			return { method: 'POST', handler: validateSessionHandler };
		case '/session/logout':
			return { method: 'POST', handler: logoutSessionHandler };
		case '/session/debug':
			return { method: 'POST', handler: debugSessionHandler };
		default:
			return null;
	}
};

const resolveAccountRoute = (pathname: string, method: string): RouteDefinition | null => {
	if (pathname === '/accounts') {
		return { method: 'POST', handler: createAccountHandler };
	}

	const segments = pathname
		.split('/')
		.filter((segment) => segment.length > 0)
		.map(decodePathSegment);
	if (segments[0] !== 'accounts') {
		return null;
	}

	if (segments.length === 3) {
		return {
			method: 'GET',
			handler: getAccountHandler,
			params: {
				provider: segments[1],
				providerUserId: segments[2],
			},
		};
	}

	if (segments.length === 2) {
		return {
			method: method === 'DELETE' ? 'DELETE' : 'PUT',
			handler: method === 'DELETE' ? deleteAccountHandler : updateAccountHandler,
			params: {
				accountId: segments[1],
			},
		};
	}

	return null;
};

const resolveRoute = (pathname: string, method: string): RouteDefinition | null => {
	return resolveSessionRoute(pathname, method) ?? resolveAccountRoute(pathname, method);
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

			const authContext = await authenticateAndAuthorize(request, env, url.pathname, url.search);
			return await route.handler(request, env, authContext.rawBody, route.params ?? {});
		} catch (error) {
			// Path only: the query string is never logged.
			const path = new URL(request.url).pathname;
			if (error instanceof SyntaxError) {
				// Fixed message: SyntaxError.message can echo a fragment of the request body.
				console.warn('Request rejected', { method: request.method, path, status: 400, errorType: 'invalid_json_body', message: 'Invalid JSON body' });
				return new Response(JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Invalid JSON body' } }, null, 2), {
					status: 400,
					headers: jsonHeaders,
				});
			}

			if (error instanceof HttpError) {
				// Only 5xx is a real failure; 4xx rejections are expected traffic and must not count as errors.
				// Never log headers, signature, cookie, token, or the request body.
				if (error.status >= 500) {
					console.error(error);
				} else {
					console.warn('Request rejected', { method: request.method, path, status: error.status, errorType: error.errorType, message: error.message });
				}
				return new Response(JSON.stringify({ error: { errorType: error.errorType, message: error.message } }, null, 2), {
					status: error.status,
					headers: jsonHeaders,
				});
			}

			console.error(error);
			return new Response(JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Internal server error' } }, null, 2), {
				status: 500,
				headers: jsonHeaders,
			});
		}
	},
} satisfies ExportedHandler<Env>;
