import { defineWorkersConfig, readD1Migrations } from '@cloudflare/vitest-pool-workers/config';
import path from 'node:path';
// Same symbol as miniflare's kCurrentWorker (not a direct dependency).
const kCurrentWorker = Symbol.for('miniflare.kCurrentWorker') as unknown as string;

export default defineWorkersConfig(async () => {
	const migrations = await readD1Migrations(path.join(__dirname, 'migrations'));

	return {
		test: {
			include: ['test/**/*.test.ts'],
			setupFiles: ['./test/apply-migrations.ts'],
			poolOptions: {
				workers: {
					singleWorker: true,
					isolatedStorage: false,
					miniflare: {
						bindings: { TEST_MIGRATIONS: migrations },
						// The Rate Limiting binding of wrangler.jsonc is not picked up by this pool version, so it is declared here too.
						ratelimits: { WRITE_LIMITER: { simple: { limit: 30, period: 60 } } },
						// The account Worker is replaced by a stateless fake (see test/fake-account-worker.js).
						workers: [{ name: 'fake-account', modules: true, scriptPath: path.join(__dirname, 'test/fake-account-worker.js') }],
						// Self service bindings stand in for a caller Worker's Service Binding (props.caller).
						serviceBindings: {
							ACCOUNTS: { name: 'fake-account', entrypoint: 'Accounts', props: { caller: 'reactions' } },
							RPC_AS_BLOG: { name: kCurrentWorker, entrypoint: 'Reactions', props: { caller: 'blog' } },
							RPC_AS_OTHER: { name: kCurrentWorker, entrypoint: 'Reactions', props: { caller: 'other' } },
							RPC_NO_PROPS: { name: kCurrentWorker, entrypoint: 'Reactions' },
						},
					},
					wrangler: {
						configPath: './wrangler.jsonc',
					},
				},
			},
		},
	};
});
