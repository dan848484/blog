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

export interface Env {
	SESSIONS: DurableObjectNamespace<SessionsDO>;
}
