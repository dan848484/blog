import type { AccountRpc } from '@blog/contracts/account';

declare module 'cloudflare:test' {
	interface ProvidedEnv extends Env {
		TEST_MIGRATIONS: D1Migration[];
		// Self service bindings with `props.caller` (see vitest.config.ts).
		RPC_AS_BLOG: AccountRpc;
		RPC_AS_SESSION_AUTHORITY: AccountRpc;
		RPC_AS_REACTIONS: AccountRpc;
		RPC_AS_OTHER: AccountRpc;
		RPC_NO_PROPS: AccountRpc;
	}
}

export {};
