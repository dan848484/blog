// session-authority has a single HMAC client (ops-tool). The production value of
// SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES (a plain_text var, checked on Cloudflare 2026-12-13) is below.
// The integration tests reuse ops-tool as the caller of every route so the handlers can be exercised over HTTP.
export const OPS_TOOL_PRODUCTION_ALLOWED_ROUTES = [
	'/session/create',
	'/session/validate',
	'/session/logout',
	'/session/debug',
	'/ops/accounts',
	'/ops/accounts/*',
] as const;

export const TEST_AUTH_CLIENT_CONFIGS = {
	'ops-tool': {
		clientId: 'ops-tool',
		secret: 'test-ops-tool-secret',
		allowedRoutes: ['/session/create', '/session/validate', '/session/logout', '/session/debug', '/accounts', '/accounts/*'],
	},
} as const;

export type TestClientId = keyof typeof TEST_AUTH_CLIENT_CONFIGS;

export const TEST_AUTH_BINDINGS = {
	SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID: TEST_AUTH_CLIENT_CONFIGS['ops-tool'].clientId,
	SESSION_AUTH_CONFIG_OPS_TOOL_SECRET: TEST_AUTH_CLIENT_CONFIGS['ops-tool'].secret,
	SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES: TEST_AUTH_CLIENT_CONFIGS['ops-tool'].allowedRoutes.join(','),
} as const;
