import type { ReactionsRpc } from '@blog/contracts/reactions';

declare module 'cloudflare:test' {
	interface ProvidedEnv extends Env {
		TEST_MIGRATIONS: D1Migration[];
		// Self service bindings with `props.caller` (see vitest.config.ts).
		RPC_AS_BLOG: ReactionsRpc;
		RPC_AS_OTHER: ReactionsRpc;
		RPC_NO_PROPS: ReactionsRpc;
	}
}

export {};
