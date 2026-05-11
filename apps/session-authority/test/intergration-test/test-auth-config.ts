export const TEST_AUTH_CLIENT_CONFIGS = {
	'next-web': {
		clientId: 'next-web',
		secret: 'test-next-web-secret',
		allowedRoutes: ['/session/create', '/session/validate', '/session/logout', '/accounts', '/accounts/*'],
	},
	'ops-tool': {
		clientId: 'ops-tool',
		secret: 'test-ops-tool-secret',
		allowedRoutes: ['/session/debug', '/ops/accounts', '/ops/accounts/*'],
	},
} as const;

export type TestClientId = keyof typeof TEST_AUTH_CLIENT_CONFIGS;

export const TEST_AUTH_BINDINGS = {
	SESSION_AUTH_CONFIG_NEXT_WEB_CLIENT_ID: TEST_AUTH_CLIENT_CONFIGS['next-web'].clientId,
	SESSION_AUTH_CONFIG_NEXT_WEB_SECRET: TEST_AUTH_CLIENT_CONFIGS['next-web'].secret,
	SESSION_AUTH_CONFIG_NEXT_WEB_ALLOWED_ROUTES: TEST_AUTH_CLIENT_CONFIGS['next-web'].allowedRoutes.join(','),
	SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID: TEST_AUTH_CLIENT_CONFIGS['ops-tool'].clientId,
	SESSION_AUTH_CONFIG_OPS_TOOL_SECRET: TEST_AUTH_CLIENT_CONFIGS['ops-tool'].secret,
	SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES: TEST_AUTH_CLIENT_CONFIGS['ops-tool'].allowedRoutes.join(','),
} as const;
