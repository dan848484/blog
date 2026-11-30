import { WorkerEntrypoint } from 'cloudflare:workers';
import { createAccountHandler, deleteAccountHandler, getAccountHandler, updateAccountHandler } from './handlers/account.handler';
import { createSessionHandler, logoutSessionHandler, validateSessionHandler } from './handlers/session.handler';
import { BadRequestError, ForbiddenError, HttpError } from './errors';
import type { Account, Env, ErrorType, RouteHandler, RouteParams } from './types';

// Callers that may use a Service Binding. The value comes from `props` in the caller's binding.
export type CallerProps = { caller?: string };

// Custom properties on a thrown Error (errorType, status) do not survive a Workers RPC call, so failures are
// returned as values instead of thrown. The error mirrors the JSON `{ error: { errorType, message } }` plus `status`.
export type RpcResult<T> = { ok: true; data: T } | { ok: false; error: { errorType: ErrorType; status: number; message: string } };

type RpcMethod =
	| 'Sessions.create'
	| 'Sessions.validate'
	| 'Sessions.logout'
	| 'Accounts.getByIdentity'
	| 'Accounts.register'
	| 'Accounts.updateDisplayName'
	| 'Accounts.delete';

// Per-method allow-list. Only the blog may call today.
const ALLOWED_CALLERS: Record<RpcMethod, readonly string[]> = {
	'Sessions.create': ['blog'],
	'Sessions.validate': ['blog'],
	'Sessions.logout': ['blog'],
	'Accounts.getByIdentity': ['blog'],
	'Accounts.register': ['blog'],
	'Accounts.updateDisplayName': ['blog'],
	'Accounts.delete': ['blog'],
};

// Route params reach the handlers as `.trim()` calls, so a non-string would be a 500. Reject it as a 400 first.
const PARAM_ERROR_TYPES: Record<keyof RouteParams, ErrorType> = {
	accountId: 'account_id_required',
	provider: 'provider_required',
	providerUserId: 'provider_user_id_required',
};

// Reuses the HTTP handlers: build the body they expect, then unwrap the `{ data }` envelope.
const callHandler = async <T>(
	env: Env,
	props: CallerProps | undefined,
	method: RpcMethod,
	handler: RouteHandler,
	body: unknown,
	params: RouteParams = {}
): Promise<RpcResult<T>> => {
	const caller = props?.caller ?? 'unknown';
	try {
		if (!ALLOWED_CALLERS[method].includes(caller)) {
			throw new ForbiddenError('Caller is not allowed', 'auth_client_not_allowed');
		}
		for (const [name, value] of Object.entries(params) as [keyof RouteParams, unknown][]) {
			if (typeof value !== 'string') {
				throw new BadRequestError(`${name} must be a string`, PARAM_ERROR_TYPES[name]);
			}
		}
		const rawBody = body === undefined ? '' : JSON.stringify(body);
		const response = await handler(new Request('https://rpc.invalid/'), env, rawBody, params);
		return { ok: true, data: ((await response.json()) as { data: T }).data };
	} catch (error) {
		// Same rule as the fetch handler: only 5xx is an error; 4xx is expected traffic.
		// Never log arguments (session IDs, provider user IDs).
		if (error instanceof HttpError && error.status < 500) {
			console.warn('RPC rejected', { caller, method, status: error.status, errorType: error.errorType, message: error.message });
			return { ok: false, error: { errorType: error.errorType, status: error.status, message: error.message } };
		}
		console.error('RPC failed', { caller, method }, error);
		const status = error instanceof HttpError ? error.status : 500;
		const errorType = error instanceof HttpError ? error.errorType : 'internal_server_error';
		return { ok: false, error: { errorType, status, message: error instanceof HttpError ? error.message : 'Internal server error' } };
	}
};

export class Sessions extends WorkerEntrypoint<Env, CallerProps> {
	create(userId: string, ttlSec: number) {
		return callHandler<{ sessionId: string; exp: number }>(this.env, this.ctx.props, 'Sessions.create', createSessionHandler, { userId, ttlSec });
	}

	validate(sessionId: string) {
		return callHandler<{ userId: string; exp: number }>(this.env, this.ctx.props, 'Sessions.validate', validateSessionHandler, { session_id: sessionId });
	}

	logout(sessionId: string) {
		return callHandler<Record<string, never>>(this.env, this.ctx.props, 'Sessions.logout', logoutSessionHandler, { session_id: sessionId });
	}
}

export class Accounts extends WorkerEntrypoint<Env, CallerProps> {
	getByIdentity(provider: string, providerUserId: string) {
		return callHandler<{ account: Account }>(this.env, this.ctx.props, 'Accounts.getByIdentity', getAccountHandler, undefined, { provider, providerUserId });
	}

	register(provider: string, providerUserId: string) {
		return callHandler<{ account: Account }>(this.env, this.ctx.props, 'Accounts.register', createAccountHandler, { provider, provider_user_id: providerUserId });
	}

	updateDisplayName(accountId: string, displayName: string) {
		return callHandler<{ account: Account }>(this.env, this.ctx.props, 'Accounts.updateDisplayName', updateAccountHandler, { display_name: displayName }, { accountId });
	}

	delete(accountId: string) {
		return callHandler<Record<string, never>>(this.env, this.ctx.props, 'Accounts.delete', deleteAccountHandler, undefined, { accountId });
	}
}
