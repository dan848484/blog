import { ForbiddenError, HttpError, UnauthorizedError } from './errors';
import type { Env } from './types';
import { getReplayGuardStub, nowSec } from './utils';

const CLIENT_ID_HEADER = 'x-client-id';
const TIMESTAMP_HEADER = 'x-timestamp';
const SIGNATURE_HEADER = 'x-signature';
const NONCE_HEADER = 'x-nonce';
const TIMESTAMP_TOLERANCE_SEC = 60 * 5;
// Small buffer added on top of the timestamp tolerance window when deciding how long
// to remember a used nonce, to absorb clock skew between the check and the DO write.
const REPLAY_GUARD_BUFFER_SEC = 10;
// Clients send a random UUID; this accepts any URL-safe token long enough to be unguessable.
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export type AuthClientConfig = {
	clientId: string;
	secret: string;
	allowedRoutes: string[];
};

export type AuthContext = {
	clientId: string;
	rawBody: string;
};

const textEncoder = new TextEncoder();

const parseAllowedRoutes = (rawAllowedRoutes: string) => {
	const allowedRoutes = rawAllowedRoutes
		.split(',')
		.map((route) => route.trim())
		.filter((route) => route.length > 0);

	if (allowedRoutes.length === 0) {
		throw new UnauthorizedError('Auth config is invalid', 'auth_config_invalid');
	}

	return allowedRoutes;
};

const buildAuthClientConfig = (configuredClientId?: string, secret?: string, allowedRoutes?: string): AuthClientConfig => {
	if (configuredClientId === undefined || secret === undefined || allowedRoutes === undefined) {
		throw new UnauthorizedError('Auth config is missing', 'auth_config_missing');
	}

	const normalizedClientId = configuredClientId.trim();
	const normalizedSecret = secret.trim();
	if (normalizedClientId.length === 0 || normalizedSecret.length === 0) {
		throw new UnauthorizedError('Auth config is invalid', 'auth_config_invalid');
	}

	return {
		clientId: normalizedClientId,
		secret: normalizedSecret,
		allowedRoutes: parseAllowedRoutes(allowedRoutes),
	};
};

const getAuthClientConfig = (env: Env, clientId: string) => {
	const clientConfigs = [
		buildAuthClientConfig(
			env.SESSION_AUTH_CONFIG_NEXT_WEB_CLIENT_ID,
			env.SESSION_AUTH_CONFIG_NEXT_WEB_SECRET,
			env.SESSION_AUTH_CONFIG_NEXT_WEB_ALLOWED_ROUTES,
		),
		buildAuthClientConfig(
			env.SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID,
			env.SESSION_AUTH_CONFIG_OPS_TOOL_SECRET,
			env.SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES,
		),
	];

	const clientConfig = clientConfigs.find((config) => config.clientId === clientId);
	if (!clientConfig) {
		throw new UnauthorizedError('Unknown client', 'auth_unknown_client');
	}

	return clientConfig;
};

// Sort query params by key (then value) so the caller can send them in any order
// while client and server still compute the same canonical string to sign.
export const canonicalizeQuery = (search: string) => {
	const params = new URLSearchParams(search);
	const entries = Array.from(params.entries()).sort(([aKey, aValue], [bKey, bValue]) => {
		if (aKey !== bKey) {
			return aKey < bKey ? -1 : 1;
		}
		return aValue < bValue ? -1 : aValue > bValue ? 1 : 0;
	});

	return entries.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
};

const createCanonicalRequest = (
	method: string,
	pathname: string,
	canonicalQuery: string,
	timestamp: string,
	nonce: string,
	rawBody: string,
) => {
	return [method.toUpperCase(), pathname, canonicalQuery, timestamp, nonce, rawBody].join('\n');
};

const parseTimestamp = (timestamp: string) => {
	if (!/^\d+$/.test(timestamp)) {
		throw new UnauthorizedError('Invalid timestamp', 'auth_invalid_timestamp');
	}

	const timestampSec = Number(timestamp);
	if (!Number.isSafeInteger(timestampSec)) {
		throw new UnauthorizedError('Invalid timestamp', 'auth_invalid_timestamp');
	}

	return timestampSec;
};

const validateTimestampTolerance = (timestampSec: number) => {
	if (Math.abs(nowSec() - timestampSec) > TIMESTAMP_TOLERANCE_SEC) {
		return new UnauthorizedError('Invalid timestamp', 'auth_invalid_timestamp');
	}

	return null;
};

const signCanonicalRequest = async (secret: string, canonicalRequest: string) => {
	const key = await crypto.subtle.importKey('raw', textEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(canonicalRequest));
	return bufferToHex(signature);
};

const bufferToHex = (buffer: ArrayBuffer) => {
	return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const verifySignature = async (signature: string, secret: string, canonicalRequest: string): Promise<boolean> => {
	const expectedSignature = await signCanonicalRequest(secret, canonicalRequest);
	if (signature.length !== expectedSignature.length) {
		return false;
	}

	// Compare every character without early exit to avoid revealing where signatures differ.
	let mismatch = 0;
	for (let i = 0; i < signature.length; i += 1) {
		mismatch |= signature.charCodeAt(i) ^ expectedSignature.charCodeAt(i);
	}

	return mismatch === 0;
};

const escapeRegex = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

const routeToRegex = (route: string): RegExp => {
	if (route.endsWith('/*')) {
		const baseRoute = escapeRegex(route.slice(0, -2));
		return new RegExp(`^${baseRoute}(?:\\/.*)?$`);
	}

	const parts = route
		.split('/')
		.filter((s) => s.length > 0)
		.map((s) => (s.startsWith(':') ? '[^/]+' : escapeRegex(s)));
	return new RegExp(`^\\/${parts.join('\\/')}$`);
};

const validateNonce = (nonce: string) => {
	if (!NONCE_PATTERN.test(nonce)) {
		return new UnauthorizedError('Invalid nonce', 'auth_invalid_nonce');
	}

	return null;
};

// The nonce is part of the signed request, so "clientId:nonce" identifies one request the
// client actually signed. Claiming it in a dedicated Durable Object means a captured,
// validly-signed request can be used exactly once, even within the timestamp tolerance window.
const claimNonceOrThrow = async (env: Env, clientId: string, nonce: string, timestampSec: number) => {
	const stub = getReplayGuardStub(`${clientId}:${nonce}`, env);
	const expMs = (timestampSec + TIMESTAMP_TOLERANCE_SEC + REPLAY_GUARD_BUFFER_SEC) * 1000;

	const response = await stub.fetch('https://replay-guard/claim', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ expMs }),
	});

	if (response.status === 409) {
		throw new UnauthorizedError('Request already used', 'auth_replayed_request');
	}
	if (!response.ok) {
		throw new HttpError(500, 'Failed to claim nonce', 'internal_server_error');
	}
};

export const validateAllowedRoute = (pathname: string, clientConfig: AuthClientConfig) => {
	const isAllowed = clientConfig.allowedRoutes.some((route) => routeToRegex(route).test(pathname));

	if (!isAllowed) {
		return new ForbiddenError(
			`Client is not allowed to access this route. ${pathname}(${clientConfig.clientId})`,
			'auth_client_not_allowed',
		);
	}

	return null;
};

export const authenticateAndAuthorize = async (request: Request, env: Env, pathname: string, search: string): Promise<AuthContext> => {
	const clientId = request.headers.get(CLIENT_ID_HEADER);
	const timestamp = request.headers.get(TIMESTAMP_HEADER);
	const signature = request.headers.get(SIGNATURE_HEADER);
	const nonce = request.headers.get(NONCE_HEADER);

	if (!clientId || !timestamp || !signature || !nonce) {
		throw new UnauthorizedError('Missing authentication headers', 'auth_headers_missing');
	}

	const nonceError = validateNonce(nonce);
	if (nonceError) {
		throw nonceError;
	}

	const timestampSec = parseTimestamp(timestamp);
	const timestampError = validateTimestampTolerance(timestampSec);
	if (timestampError) {
		throw timestampError;
	}

	const clientConfig = getAuthClientConfig(env, clientId);
	const routeError = validateAllowedRoute(pathname, clientConfig);
	if (routeError) {
		throw routeError;
	}

	const rawBody = await request.text();
	const canonicalQuery = canonicalizeQuery(search);
	const canonicalRequest = createCanonicalRequest(request.method, pathname, canonicalQuery, timestamp, nonce, rawBody);
	const isValid = await verifySignature(signature, clientConfig.secret, canonicalRequest);
	if (!isValid) {
		throw new UnauthorizedError('Invalid signature', 'auth_invalid_signature');
	}

	// Only claim the nonce once the signature itself is proven valid, so an attacker
	// without the secret can't burn a legitimate request's nonce ahead of time.
	await claimNonceOrThrow(env, clientId, nonce, timestampSec);

	return {
		clientId,
		rawBody,
	};
};
