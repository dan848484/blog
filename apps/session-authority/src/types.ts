import type { AccountRpc } from '@blog/contracts/account';
import type { ReplayGuardDO } from './replay-guard-do';
import type { SessionsDO } from './sessions-do';

export interface SessionRecord {
	userId: string;
	exp: number; // unix seconds
	revoked: boolean;
	createdAt: number;
	lastValidatedAt?: number; // unix seconds
	revokedAt?: number; // unix seconds
}

export interface CreateSessionInput {
	userId: string;
	ttlSec: number;
}

export interface ValidateSessionInput {
	session_id: string;
}

export interface LogoutSessionInput {
	session_id: string;
}

export interface DebugSessionInput {
	session_id: string;
}

export type ErrorType =
	| 'user_id_required'
	| 'ttl_sec_invalid'
	| 'session_id_required'
	| 'account_not_found'
	| 'account_unavailable'
	| 'method_not_allowed'
	| 'auth_headers_missing'
	| 'auth_invalid_timestamp'
	| 'auth_invalid_signature'
	| 'auth_invalid_nonce'
	| 'auth_replayed_request'
	| 'auth_unknown_client'
	| 'auth_client_not_allowed'
	| 'auth_config_missing'
	| 'auth_config_invalid'
	| 'session_not_found'
	| 'session_revoked'
	| 'session_expired'
	| 'unknown_route'
	| 'unknown_endpoint'
	| 'session_debug_fetch_failed'
	| 'session_creation_failed'
	| 'internal_server_error';

export interface ApiSuccess<T> {
	data: T;
}

export interface ApiFailure {
	error: {
		errorType: ErrorType;
		message?: string;
	};
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export type CreateSessionResponse = ApiResponse<{ sessionId: string; exp: number }>;
export type ValidateSessionResponse = ApiResponse<{ userId: string; exp: number }>;
export type LogoutSessionResponse = ApiResponse<Record<string, never>>;
export type DebugSessionResponse = ApiResponse<{ session: SessionRecord }>;

export interface Env {
	ACCOUNTS: AccountRpc;
	SESSIONS: DurableObjectNamespace<SessionsDO>;
	REPLAY_GUARD: DurableObjectNamespace<ReplayGuardDO>;
	SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID: string;
	SESSION_AUTH_CONFIG_OPS_TOOL_SECRET: string;
	SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES: string;
}

export type RouteHandler = (request: Request, env: Env, rawBody: string) => Promise<Response>;

export type RouteDefinition = {
	handler: RouteHandler;
	method: string;
};
