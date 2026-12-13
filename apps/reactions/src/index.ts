import { WorkerEntrypoint } from 'cloudflare:workers';

// The caller name comes from `props` in the caller's Service Binding.
export type CallerProps = { caller?: string };

// The RPC methods are added by the next slices (see docs/design-doc/20261018_line_reactions).
export class Reactions extends WorkerEntrypoint<Env, CallerProps> {}

// No public HTTP API: the Worker is reached only through Service Bindings.
export default {
	fetch() {
		return new Response('Not Found', { status: 404 });
	},
} satisfies ExportedHandler<Env>;
