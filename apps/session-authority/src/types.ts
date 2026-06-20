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

export interface RegisterAccountInput {
	provider: string;
	provider_user_id: string;
}

export interface UpdateAccountInput {
	display_name: string;
}

export type AccountState = 'onboarding' | 'active' | 'suspended' | 'deleted';
export type AccountListSort = 'created_desc' | 'created_asc' | 'last_login_desc' | 'last_login_asc';

export interface Account {
	accountId: string;
	state: AccountState;
	displayName: string | null;
	createdAt: string;
	updatedAt: string;
	activatedAt: string | null;
	deletedAt: string | null;
	lastLoginAt: string | null;
}

export type ErrorType =
	| 'user_id_required'
	| 'ttl_sec_invalid'
	| 'session_id_required'
	| 'provider_required'
	| 'provider_user_id_required'
	| 'account_id_required'
	| 'display_name_required'
	| 'account_not_found'
	| 'account_deleted'
	| 'account_list_query_invalid'
	| 'account_last_login_update_failed'
	| 'account_registration_failed'
	| 'method_not_allowed'
	| 'auth_headers_missing'
	| 'auth_invalid_timestamp'
	| 'auth_invalid_signature'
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
export type GetAccountResponse = ApiResponse<{ account: Account }>;
export type RegisterAccountResponse = ApiResponse<{ account: Account }>;
export type UpdateAccountResponse = ApiResponse<{ account: Account }>;
export type DeleteAccountResponse = ApiResponse<Record<string, never>>;
export type ListAccountsResponse = ApiResponse<{ accounts: Account[] }>;
export type HardDeleteAccountResponse = ApiResponse<Record<string, never>>;

export interface Env {
	ACCOUNTS_DB: D1Database;
	SESSIONS: DurableObjectNamespace<SessionsDO>;
	SESSION_AUTH_CONFIG_NEXT_WEB_CLIENT_ID: string;
	SESSION_AUTH_CONFIG_NEXT_WEB_SECRET: string;
	SESSION_AUTH_CONFIG_NEXT_WEB_ALLOWED_ROUTES: string;
	SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID: string;
	SESSION_AUTH_CONFIG_OPS_TOOL_SECRET: string;
	SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES: string;
}

export type RouteParams = {
	accountId?: string;
	provider?: string;
	providerUserId?: string;
};

export type RouteHandler = (request: Request, env: Env, rawBody: string, params: RouteParams) => Promise<Response>;

export type RouteDefinition = {
	handler: RouteHandler;
	method: string;
	params?: RouteParams;
};
