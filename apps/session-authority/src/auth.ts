import { ForbiddenError, UnauthorizedError } from './errors';
import type { Env } from './types';
import { nowSec } from './utils';

const CLIENT_ID_HEADER = 'x-client-id';
const TIMESTAMP_HEADER = 'x-timestamp';
const SIGNATURE_HEADER = 'x-signature';
const TIMESTAMP_TOLERANCE_SEC = 60 * 5;

type AuthClientConfig = {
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

const buildAuthClientConfig = ({
	configuredClientId,
	secret,
	allowedRoutes,
}: {
	configuredClientId?: string;
	secret?: string;
	allowedRoutes?: string;
}): AuthClientConfig => {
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
		buildAuthClientConfig({
			configuredClientId: env.SESSION_AUTH_CONFIG_NEXT_WEB_CLIENT_ID,
			secret: env.SESSION_AUTH_CONFIG_NEXT_WEB_SECRET,
			allowedRoutes: env.SESSION_AUTH_CONFIG_NEXT_WEB_ALLOWED_ROUTES,
		}),
		buildAuthClientConfig({
			configuredClientId: env.SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID,
			secret: env.SESSION_AUTH_CONFIG_OPS_TOOL_SECRET,
			allowedRoutes: env.SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES,
		}),
	];

	const clientConfig = clientConfigs.find((config) => config.clientId === clientId);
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

const validateTimestampTolerance = (timestampSec: number) => {
	if (Math.abs(nowSec() - timestampSec) > TIMESTAMP_TOLERANCE_SEC) {
		return new UnauthorizedError('Invalid timestamp', 'auth_invalid_timestamp');
	}

	return null;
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

const validateAllowedRoute = (pathname: string, clientConfig: AuthClientConfig) => {
	if (!clientConfig.allowedRoutes.includes(pathname)) {
		return new ForbiddenError('Client is not allowed to access this route', 'auth_client_not_allowed');
	}

	return null;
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
