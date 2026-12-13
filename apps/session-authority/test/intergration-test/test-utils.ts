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
import { TEST_AUTH_CLIENT_CONFIGS, type TestClientId } from './test-auth-config';

const textEncoder = new TextEncoder();

// Mirrors apps/session-authority/src/auth.ts#canonicalizeQuery.
const canonicalizeQuery = (search: string) => {
	const params = new URLSearchParams(search);
	const entries = Array.from(params.entries()).sort(([aKey, aValue], [bKey, bValue]) => {
		if (aKey !== bKey) {
			return aKey < bKey ? -1 : 1;
		}
		return aValue < bValue ? -1 : aValue > bValue ? 1 : 0;
	});

	return entries.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
};

export const createSignedHeaders = async ({
	method,
	pathname,
	search = '',
	rawBody,
	clientId = 'ops-tool',
	timestamp = Math.floor(Date.now() / 1000).toString(),
	nonce = crypto.randomUUID(),
}: {
	method: string;
	pathname: string;
	search?: string;
	rawBody: string;
	clientId?: TestClientId;
	timestamp?: string;
	nonce?: string;
}) => {
	const secret = TEST_AUTH_CLIENT_CONFIGS[clientId].secret;
	const key = await crypto.subtle.importKey('raw', textEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
		'sign',
	]);
	const canonicalQuery = canonicalizeQuery(search);
	const canonicalRequest = [method.toUpperCase(), pathname, canonicalQuery, timestamp, nonce, rawBody].join('\n');
	const signatureBuffer = await crypto.subtle.sign('HMAC', key, textEncoder.encode(canonicalRequest));
	const signature = Array.from(new Uint8Array(signatureBuffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

	return {
		'content-type': 'application/json',
		'x-client-id': clientId,
		'x-timestamp': timestamp,
		'x-signature': signature,
		'x-nonce': nonce,
	};
};

export const post = async <T>(
	pathname: string,
	body: unknown,
	options?: {
		clientId?: TestClientId;
		timestamp?: string;
		overrideHeaders?: Record<string, string>;
	}
) => {
	const rawBody = JSON.stringify(body);
	const url = new URL(`https://example.com${pathname}`);
	const headers = await createSignedHeaders({
		method: 'POST',
		pathname: url.pathname,
		search: url.search,
		rawBody,
		clientId: options?.clientId,
		timestamp: options?.timestamp,
	});

	return SELF.fetch(url.toString(), {
		method: 'POST',
		headers: {
			...headers,
			...options?.overrideHeaders,
		},
		body: rawBody,
	});
};

export const get = async (
	pathname: string,
	options?: { clientId?: TestClientId; overrideHeaders?: Record<string, string>; timestamp?: string }
) => {
	const url = new URL(`https://example.com${pathname}`);
	const headers = await createSignedHeaders({
		method: 'GET',
		pathname: url.pathname,
		search: url.search,
		rawBody: '',
		clientId: options?.clientId,
		timestamp: options?.timestamp,
	});

	return SELF.fetch(url.toString(), {
		method: 'GET',
		headers: {
			...headers,
			...options?.overrideHeaders,
		},
	});
};

export const expectError = async (response: Response, status: number, errorType: ErrorType) => {
	expect(response.status).toBe(status);
	const payload = (await response.json()) as ApiFailure;
	expect(payload.error.errorType).toBe(errorType);
	expect(payload.error.message).toEqual(expect.any(String));
};

export const createSession = async (
	overrides?: Partial<{ userId: string; ttlSec: number }>,
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const body = {
		userId: 'user-1',
		ttlSec: 60,
		...overrides,
	};

	const response = await post<CreateSessionResponse>(
		'/session/create',
		body,
		options
	);

	expect(response.status).toBe(201);
	const payload = (await response.json()) as ApiSuccess<{ sessionId: string; exp: number }>;
	expect(payload.data.sessionId).toEqual(expect.any(String));
	expect(payload.data.exp).toEqual(expect.any(Number));

	return payload.data;
};

export const validateSession = async (
	sessionId: string,
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const response = await post<ValidateSessionResponse>(
		'/session/validate',
		{
			session_id: sessionId,
		},
		options
	);
	return {
		response,
		payload: (await response.json()) as ValidateSessionResponse,
	};
};

export const logoutSession = async (
	sessionId: string,
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const response = await post<LogoutSessionResponse>(
		'/session/logout',
		{
			session_id: sessionId,
		},
		options
	);
	return {
		response,
		payload: (await response.json()) as LogoutSessionResponse,
	};
};

export const debugSession = async (
	sessionId: string,
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const response = await post<DebugSessionResponse>(
		'/session/debug',
		{
			session_id: sessionId,
		},
		{ clientId: 'ops-tool', ...options }
	);
	return {
		response,
		payload: (await response.clone().json()) as DebugSessionResponse,
	};
};

export const getSessionStub = (sessionId: string) => {
	const id = env.SESSIONS.idFromName(sessionId);
	return env.SESSIONS.get(id);
};

