declare module 'cloudflare:test' {
	interface ProvidedEnv extends Env {
		TEST_MIGRATIONS: D1Migration[];
		// Self service bindings with `props.caller` (see vitest.config.ts).
		RPC_AS_BLOG: Service<import('../src/index').Reactions>;
		RPC_AS_OTHER: Service<import('../src/index').Reactions>;
		RPC_NO_PROPS: Service<import('../src/index').Reactions>;
	}
}

export {};
