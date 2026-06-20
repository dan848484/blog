import { env, SELF } from 'cloudflare:test';
import { expect } from 'vitest';
import type {
	Account,
	ApiFailure,
	ApiSuccess,
	CreateSessionResponse,
	DeleteAccountResponse,
	DebugSessionResponse,
	ErrorType,
	GetAccountResponse,
	HardDeleteAccountResponse,
	ListAccountsResponse,
	LogoutSessionResponse,
	RegisterAccountResponse,
	UpdateAccountResponse,
	ValidateSessionResponse,
} from '../../src/types';
import { TEST_AUTH_CLIENT_CONFIGS, type TestClientId } from './test-auth-config';

const textEncoder = new TextEncoder();

const createSignedHeaders = async ({
	method,
	pathname,
	rawBody,
	clientId = 'next-web',
	timestamp = Math.floor(Date.now() / 1000).toString(),
}: {
	method: string;
	pathname: string;
	rawBody: string;
	clientId?: TestClientId;
	timestamp?: string;
}) => {
	const secret = TEST_AUTH_CLIENT_CONFIGS[clientId].secret;
	const key = await crypto.subtle.importKey('raw', textEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
		'sign',
	]);
	const canonicalRequest = [method.toUpperCase(), pathname, timestamp, rawBody].join('\n');
	const signatureBuffer = await crypto.subtle.sign('HMAC', key, textEncoder.encode(canonicalRequest));
	const signature = Array.from(new Uint8Array(signatureBuffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

	return {
		'content-type': 'application/json',
		'x-client-id': clientId,
		'x-timestamp': timestamp,
		'x-signature': signature,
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
	const headers = await createSignedHeaders({
		method: 'POST',
		pathname,
		rawBody,
		clientId: options?.clientId,
		timestamp: options?.timestamp,
	});

	return SELF.fetch(`https://example.com${pathname}`, {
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
	const signedPathname = new URL(`https://example.com${pathname}`).pathname;
	const headers = await createSignedHeaders({
		method: 'GET',
		pathname: signedPathname,
		rawBody: '',
		clientId: options?.clientId,
		timestamp: options?.timestamp,
	});

	return SELF.fetch(`https://example.com${pathname}`, {
		method: 'GET',
		headers: {
			...headers,
			...options?.overrideHeaders,
		},
	});
};

export const put = async <T>(
	pathname: string,
	body: unknown,
	options?: {
		clientId?: TestClientId;
		timestamp?: string;
		overrideHeaders?: Record<string, string>;
	}
) => {
	const rawBody = JSON.stringify(body);
	const headers = await createSignedHeaders({
		method: 'PUT',
		pathname,
		rawBody,
		clientId: options?.clientId,
		timestamp: options?.timestamp,
	});

	return SELF.fetch(`https://example.com${pathname}`, {
		method: 'PUT',
		headers: {
			...headers,
			...options?.overrideHeaders,
		},
		body: rawBody,
	});
};

export const del = async (
	pathname: string,
	options?: {
		clientId?: TestClientId;
		timestamp?: string;
		overrideHeaders?: Record<string, string>;
	}
) => {
	const signedPathname = new URL(`https://example.com${pathname}`).pathname;
	const headers = await createSignedHeaders({
		method: 'DELETE',
		pathname: signedPathname,
		rawBody: '',
		clientId: options?.clientId,
		timestamp: options?.timestamp,
	});

	return SELF.fetch(`https://example.com${pathname}`, {
		method: 'DELETE',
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
	await env.ACCOUNTS_DB.prepare(`INSERT OR IGNORE INTO users (public_id, state) VALUES (?, 'active')`).bind(body.userId).run();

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

export const ensureAccountsSchema = async () => {
	await env.ACCOUNTS_DB.batch([
		env.ACCOUNTS_DB.prepare(`CREATE TABLE IF NOT EXISTS users (
			id INTEGER PRIMARY KEY,
			public_id TEXT NOT NULL UNIQUE,
			state TEXT NOT NULL DEFAULT 'onboarding' CHECK (
				state IN ('onboarding', 'active', 'suspended', 'deleted')
			),
			display_name TEXT,
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			activated_at TEXT,
			suspended_at TEXT,
			deleted_at TEXT,
			last_login_at TEXT
		)`),
		env.ACCOUNTS_DB.prepare(`CREATE INDEX IF NOT EXISTS users_state_idx ON users (state)`),
		env.ACCOUNTS_DB.prepare(`CREATE TABLE IF NOT EXISTS user_identities (
			id INTEGER PRIMARY KEY,
			user_id INTEGER NOT NULL,
			provider TEXT NOT NULL,
			provider_user_id TEXT NOT NULL,
			email TEXT,
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (user_id) REFERENCES users (id),
			UNIQUE (provider, provider_user_id)
		)`),
		env.ACCOUNTS_DB.prepare(`CREATE INDEX IF NOT EXISTS user_identities_user_id_idx ON user_identities (user_id)`),
	]);
};

export const resetAccountsDb = async () => {
	await ensureAccountsSchema();
	await env.ACCOUNTS_DB.batch([
		env.ACCOUNTS_DB.prepare(`DELETE FROM user_identities`),
		env.ACCOUNTS_DB.prepare(`DELETE FROM users`),
	]);
};

export const getAccountByIdentity = async (
	provider: string,
	providerUserId: string,
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const pathname = `/accounts/${encodeURIComponent(provider)}/${encodeURIComponent(providerUserId)}`;
	const response = await get(pathname, options);
	return {
		response,
		payload: (await response.clone().json()) as GetAccountResponse,
	};
};

export const registerAccount = async (
	body: { provider: string; provider_user_id: string },
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const response = await post<RegisterAccountResponse>('/accounts', body, options);
	return {
		response,
		payload: (await response.clone().json()) as RegisterAccountResponse,
	};
};

export const updateAccount = async (
	accountId: string,
	body: { display_name: string },
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const response = await put<UpdateAccountResponse>(`/accounts/${accountId}`, body, options);
	return {
		response,
		payload: (await response.clone().json()) as UpdateAccountResponse,
	};
};

export const deleteAccount = async (
	accountId: string,
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const response = await del(`/accounts/${accountId}`, options);
	return {
		response,
		payload: (await response.clone().json()) as DeleteAccountResponse,
	};
};

export const listAccounts = async (
	query = '',
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const response = await get(`/ops/accounts${query}`, { clientId: 'ops-tool', ...options });
	return {
		response,
		payload: (await response.clone().json()) as ListAccountsResponse,
	};
};

export const hardDeleteAccount = async (
	accountId: string,
	options?: { clientId?: TestClientId; timestamp?: string; overrideHeaders?: Record<string, string> }
) => {
	const response = await del(`/ops/accounts/${accountId}`, { clientId: 'ops-tool', ...options });
	return {
		response,
		payload: (await response.clone().json()) as HardDeleteAccountResponse,
	};
};

export const expectAccountPayload = (account: Account) => {
	expect(account.accountId).toEqual(expect.any(String));
	expect(account.state).toEqual(expect.any(String));
	expect(account.createdAt).toEqual(expect.any(String));
	expect(account.updatedAt).toEqual(expect.any(String));
	expect(account.lastLoginAt === null || typeof account.lastLoginAt === 'string').toBe(true);
};
