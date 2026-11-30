import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';
import { TEST_AUTH_BINDINGS } from './test/intergration-test/test-auth-config';
// Same symbol as miniflare's kCurrentWorker (not a direct dependency).
const kCurrentWorker = Symbol.for('miniflare.kCurrentWorker') as unknown as string;

export default defineWorkersConfig({
	test: {
		include: ['test/intergration-test/**/*.test.ts', 'test/unit-test/**/*.test.ts'],
		poolOptions: {
			workers: {
				// Both integration files reset the same D1 database (isolatedStorage is off), so they must run one after another.
				singleWorker: true,
				isolatedStorage: false,
				miniflare: {
					bindings: TEST_AUTH_BINDINGS,
					// Self service bindings stand in for a caller Worker's Service Binding (props.caller).
					serviceBindings: {
						RPC_SESSIONS_AS_BLOG: { name: kCurrentWorker, entrypoint: 'Sessions', props: { caller: 'blog' } },
						RPC_ACCOUNTS_AS_BLOG: { name: kCurrentWorker, entrypoint: 'Accounts', props: { caller: 'blog' } },
						RPC_SESSIONS_AS_OTHER: { name: kCurrentWorker, entrypoint: 'Sessions', props: { caller: 'other' } },
						RPC_ACCOUNTS_AS_OTHER: { name: kCurrentWorker, entrypoint: 'Accounts', props: { caller: 'other' } },
						RPC_SESSIONS_NO_PROPS: { name: kCurrentWorker, entrypoint: 'Sessions' },
					},
				},
				wrangler: {
					configPath: './wrangler.jsonc',
				},
			},
		},
	},
});
