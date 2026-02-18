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

export type ErrorCode =
	| 'BadRequestError'
	| 'UnauthorizedError'
	| 'NotFoundError'
	| 'MethodNotAllowedError'
	| 'InternalServerError';

export interface ApiSuccess<T> {
	ok: true;
	data: T;
}

export interface ApiFailure<C extends string = ErrorCode> {
	ok: false;
	error: {
		code: C;
		message?: string;
	};
}

export type ApiResponse<T, C extends string = ErrorCode> = ApiSuccess<T> | ApiFailure<C>;

export type CreateSessionResponse = ApiResponse<{ sessionId: string; exp: number }>;
export type ValidateSessionResponse = ApiResponse<{ userId: string; exp: number }>;
export type LogoutSessionResponse = ApiResponse<Record<string, never>>;
export type DebugSessionResponse = ApiResponse<{ session: SessionRecord }>;

export interface Env {
	SESSIONS: DurableObjectNamespace<SessionsDO>;
}
