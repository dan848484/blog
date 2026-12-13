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
						// Self service bindings stand in for a caller Worker's Service Binding (props.caller).
						serviceBindings: {
							RPC_AS_BLOG: { name: kCurrentWorker, entrypoint: 'Accounts', props: { caller: 'blog' } },
							RPC_AS_SESSION_AUTHORITY: { name: kCurrentWorker, entrypoint: 'Accounts', props: { caller: 'session-authority' } },
							RPC_AS_REACTIONS: { name: kCurrentWorker, entrypoint: 'Accounts', props: { caller: 'reactions' } },
							RPC_AS_OTHER: { name: kCurrentWorker, entrypoint: 'Accounts', props: { caller: 'other' } },
							RPC_NO_PROPS: { name: kCurrentWorker, entrypoint: 'Accounts' },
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
