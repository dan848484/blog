import { ForbiddenError, UnauthorizedError } from './errors';
import type { Env } from './types';
import { nowSec } from './utils';

const CLIENT_ID_HEADER = 'x-client-id';
const TIMESTAMP_HEADER = 'x-timestamp';
const SIGNATURE_HEADER = 'x-signature';
const TIMESTAMP_TOLERANCE_SEC = 60 * 5;

type AuthClientConfig = {
	secret: string;
	allowedRoutes: string[];
};

type AuthConfig = {
	clients: Record<string, AuthClientConfig>;
};

export type AuthContext = {
	clientId: string;
	rawBody: string;
};

const textEncoder = new TextEncoder();

const parseAuthConfig = (rawConfig: string): AuthConfig => {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawConfig);
	} catch {
		throw new UnauthorizedError('Auth config is invalid', 'auth_config_invalid');
	}

	if (!parsed || typeof parsed !== 'object' || !('clients' in parsed)) {
		throw new UnauthorizedError('Auth config is invalid', 'auth_config_invalid');
	}

	const clients = (parsed as { clients?: unknown }).clients;
	if (!clients || typeof clients !== 'object') {
		throw new UnauthorizedError('Auth config is invalid', 'auth_config_invalid');
	}

	for (const [clientId, clientConfig] of Object.entries(clients)) {
		if (!clientConfig || typeof clientConfig !== 'object') {
			throw new UnauthorizedError(`Auth config for ${clientId} is invalid`, 'auth_config_invalid');
		}

		const secret = (clientConfig as { secret?: unknown }).secret;
		const allowedRoutes = (clientConfig as { allowedRoutes?: unknown }).allowedRoutes;
		if (typeof secret !== 'string' || secret.length === 0 || !Array.isArray(allowedRoutes)) {
			throw new UnauthorizedError(`Auth config for ${clientId} is invalid`, 'auth_config_invalid');
		}

		if (allowedRoutes.some((route) => typeof route !== 'string' || route.length === 0)) {
			throw new UnauthorizedError(`Auth config for ${clientId} is invalid`, 'auth_config_invalid');
		}
	}

	return parsed as AuthConfig;
};

const getAuthClientConfig = (env: Env, clientId: string) => {
	if (!env.SESSION_AUTH_CONFIG) {
		throw new UnauthorizedError('Auth config is missing', 'auth_config_missing');
	}

	const authConfig = parseAuthConfig(env.SESSION_AUTH_CONFIG);
	const clientConfig = authConfig.clients[clientId];
	if (!clientConfig) {
		throw new UnauthorizedError('Unknown client', 'auth_unknown_client');
	}

	return clientConfig;
};

const createCanonicalRequest = ({
	method,
	pathname,
	timestamp,
	rawBody,
}: {
	method: string;
	pathname: string;
	timestamp: string;
	rawBody: string;
}) => {
	return [method.toUpperCase(), pathname, timestamp, rawBody].join('\n');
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

const assertTimestampWithinTolerance = (timestampSec: number) => {
	if (Math.abs(nowSec() - timestampSec) > TIMESTAMP_TOLERANCE_SEC) {
		throw new UnauthorizedError('Invalid timestamp', 'auth_invalid_timestamp');
	}
};

const importHmacKey = async (secret: string) => {
	return crypto.subtle.importKey('raw', textEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
};

const signCanonicalRequest = async (secret: string, canonicalRequest: string) => {
	const key = await importHmacKey(secret);
	const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(canonicalRequest));
	return bufferToHex(signature);
};

const bufferToHex = (buffer: ArrayBuffer) => {
	return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const constantTimeEqual = (left: string, right: string) => {
	if (left.length !== right.length) {
		return false;
	}

	let mismatch = 0;
	for (let index = 0; index < left.length; index += 1) {
		mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
	}

	return mismatch === 0;
};

const assertAllowedRoute = (pathname: string, clientConfig: AuthClientConfig) => {
	if (!clientConfig.allowedRoutes.includes(pathname)) {
		throw new ForbiddenError('Client is not allowed to access this route', 'auth_client_not_allowed');
	}
};

export const authenticateAndAuthorize = async (
	request: Request,
	env: Env,
	pathname: string
): Promise<AuthContext> => {
	const clientId = request.headers.get(CLIENT_ID_HEADER);
	const timestamp = request.headers.get(TIMESTAMP_HEADER);
	const signature = request.headers.get(SIGNATURE_HEADER);

	if (!clientId || !timestamp || !signature) {
		throw new UnauthorizedError('Missing authentication headers', 'auth_headers_missing');
	}

	const timestampSec = parseTimestamp(timestamp);
	assertTimestampWithinTolerance(timestampSec);

	const clientConfig = getAuthClientConfig(env, clientId);
	assertAllowedRoute(pathname, clientConfig);

	const rawBody = await request.text();
	const canonicalRequest = createCanonicalRequest({
		method: request.method,
		pathname,
		timestamp,
		rawBody,
	});
	const expectedSignature = await signCanonicalRequest(clientConfig.secret, canonicalRequest);
	if (!constantTimeEqual(signature, expectedSignature)) {
		throw new UnauthorizedError('Invalid signature', 'auth_invalid_signature');
	}

	return {
		clientId,
		rawBody,
	};
};
