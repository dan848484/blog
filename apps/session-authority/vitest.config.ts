import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';
import { TEST_AUTH_BINDINGS } from './test/intergration-test/test-auth-config';

export default defineWorkersConfig({
	test: {
		include: ['test/intergration-test/**/*.test.ts', 'test/unit-test/**/*.test.ts'],
		poolOptions: {
			workers: {
				isolatedStorage: false,
				miniflare: {
					bindings: TEST_AUTH_BINDINGS,
				},
				wrangler: {
					configPath: './wrangler.jsonc',
				},
			},
		},
	},
});
