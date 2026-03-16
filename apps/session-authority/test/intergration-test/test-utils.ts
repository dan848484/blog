import { env, SELF } from 'cloudflare:test';
import { expect } from 'vitest';
import type {
	ApiFailure,
	ApiSuccess,
	CreateSessionResponse,
	DebugSessionResponse,
	ErrorType,
	LogoutSessionResponse,
	ValidateSessionResponse,
} from '../../src/types';

const jsonHeaders = { 'content-type': 'application/json' };

export const post = async <T>(pathname: string, body: unknown) => {
	return SELF.fetch(`https://example.com${pathname}`, {
		method: 'POST',
		headers: jsonHeaders,
		body: JSON.stringify(body),
	});
};

export const get = async (pathname: string) => {
	return SELF.fetch(`https://example.com${pathname}`, {
		method: 'GET',
	});
};

export const expectError = async (response: Response, status: number, errorType: ErrorType) => {
	expect(response.status).toBe(status);
	const payload = (await response.json()) as ApiFailure;
	expect(payload.error.errorType).toBe(errorType);
	expect(payload.error.message).toEqual(expect.any(String));
};

export const createSession = async (overrides?: Partial<{ userId: string; ttlSec: number }>) => {
	const response = await post<CreateSessionResponse>('/session/create', {
		userId: 'user-1',
		ttlSec: 60,
		...overrides,
	});

	expect(response.status).toBe(201);
	const payload = (await response.json()) as ApiSuccess<{ sessionId: string; exp: number }>;
	expect(payload.data.sessionId).toEqual(expect.any(String));
	expect(payload.data.exp).toEqual(expect.any(Number));

	return payload.data;
};

export const validateSession = async (sessionId: string) => {
	const response = await post<ValidateSessionResponse>('/session/validate', {
		session_id: sessionId,
	});
	return {
		response,
		payload: (await response.json()) as ValidateSessionResponse,
	};
};

export const logoutSession = async (sessionId: string) => {
	const response = await post<LogoutSessionResponse>('/session/logout', {
		session_id: sessionId,
	});
	return {
		response,
		payload: (await response.json()) as LogoutSessionResponse,
	};
};

export const debugSession = async (sessionId: string) => {
	const response = await post<DebugSessionResponse>('/session/debug', {
		session_id: sessionId,
	});
	return {
		response,
		payload: (await response.json()) as DebugSessionResponse,
	};
};

export const getSessionStub = (sessionId: string) => {
	const id = env.SESSIONS.idFromName(sessionId);
	return env.SESSIONS.get(id);
};
