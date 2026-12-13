import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';
// Same symbol as miniflare's kCurrentWorker (not a direct dependency).
const kCurrentWorker = Symbol.for('miniflare.kCurrentWorker') as unknown as string;

export default defineWorkersConfig({
	test: {
		include: ['test/**/*.test.ts'],
		poolOptions: {
			workers: {
				singleWorker: true,
				isolatedStorage: false,
				miniflare: {
					// Self service bindings stand in for a caller Worker's Service Binding (props.caller).
					serviceBindings: {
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
});
