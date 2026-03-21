import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
	test: {
		include: ['test/intergration-test/**/*.test.ts'],
		poolOptions: {
			workers: {
				isolatedStorage: false,
				miniflare: {
					bindings: {
						SESSION_AUTH_CONFIG_NEXT_WEB_CLIENT_ID: 'next-web',
						SESSION_AUTH_CONFIG_NEXT_WEB_SECRET: 'test-next-web-secret',
						SESSION_AUTH_CONFIG_NEXT_WEB_ALLOWED_ROUTES: '/session/create,/session/validate,/session/logout',
						SESSION_AUTH_CONFIG_OPS_TOOL_CLIENT_ID: 'ops-tool',
						SESSION_AUTH_CONFIG_OPS_TOOL_SECRET: 'test-ops-tool-secret',
						SESSION_AUTH_CONFIG_OPS_TOOL_ALLOWED_ROUTES: '/session/debug',
					},
				},
				wrangler: {
					configPath: './wrangler.jsonc',
				},
			},
		},
	},
});
