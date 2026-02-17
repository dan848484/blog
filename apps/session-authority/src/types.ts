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

export interface Env {
	SESSIONS: DurableObjectNamespace<SessionsDO>;
}
