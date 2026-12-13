import type { AccountRpc } from '@blog/contracts/account';
import type { ManifestBlock, ReactionsErrorCode, ReactionsResult, ReactionsRpc } from '@blog/contracts/reactions';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { registerManifest } from './blocks/blocks.service';
import { addReaction, getArticleReactions, removeReaction, type ReactionsDeps } from './reactions/reactions.service';

// The caller name comes from `props` in the caller's Service Binding.
export type CallerProps = { caller?: string };

// Per-method allow-list.
const ALLOWED_CALLERS: Record<keyof ReactionsRpc, readonly string[]> = {
	getArticleReactions: ['blog'],
	addReaction: ['blog'],
	removeReaction: ['blog'],
	registerManifest: ['blog'],
};

const BLOCK_KINDS: readonly string[] = ['paragraph', 'heading', 'list_item', 'image', 'carousel'];
const MAX_BLOCKS_PER_MANIFEST = 500;
const MAX_ID_LENGTH = 128;

const ok = <T>(value: T): ReactionsResult<T> => ({ ok: true, value });
const fail = (code: ReactionsErrorCode): ReactionsResult<never> => ({ ok: false, error: { code } });

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

const isManifest = (blocks: unknown): blocks is ManifestBlock[] => {
	if (!Array.isArray(blocks) || blocks.length > MAX_BLOCKS_PER_MANIFEST) {
		return false;
	}
	const keys = new Set<string>();
	for (const block of blocks) {
		if (!block || !isId(block.key) || !BLOCK_KINDS.includes(block.kind) || keys.has(block.key)) {
			return false;
		}
		keys.add(block.key);
	}
	return true;
};

export class Reactions extends WorkerEntrypoint<Env, CallerProps> implements ReactionsRpc {
	private reactionsDeps(): ReactionsDeps {
		return {
			db: this.env.REACTIONS_DB,
			// The generated `Env` types the binding as an untyped Service; the RPC types come from the contract.
			accounts: this.env.ACCOUNTS as unknown as AccountRpc,
			writeLimiter: this.env.WRITE_LIMITER,
			now: () => new Date().toISOString(),
		};
	}

	// Checks the caller, then runs the call. Expected failures come back as values.
	// An unexpected error is logged here (never with the arguments) and rethrown, so the caller sees a rejected promise.
	private async guarded<T>(method: keyof ReactionsRpc, valid: boolean, run: () => Promise<ReactionsResult<T>>): Promise<ReactionsResult<T>> {
		const caller = this.ctx.props?.caller ?? 'unknown';
		if (!ALLOWED_CALLERS[method].includes(caller)) {
			console.warn('Reactions RPC rejected', { caller, method, code: 'caller_not_allowed' });
			return fail('caller_not_allowed');
		}
		if (!valid) {
			return fail('invalid_argument');
		}
		try {
			return await run();
		} catch (error) {
			console.error({ caller, method }, error);
			throw error;
		}
	}

	getArticleReactions(articleId: string, manifestHash: string, viewerAccountId: string | null) {
		const valid = isId(articleId) && isId(manifestHash) && (viewerAccountId === null || isId(viewerAccountId));
		return this.guarded('getArticleReactions', valid, () => getArticleReactions(this.reactionsDeps(), articleId, manifestHash, viewerAccountId));
	}

	addReaction(articleId: string, blockKey: string, accountId: string, emoji: string) {
		const valid = isId(articleId) && isId(blockKey) && isId(accountId) && typeof emoji === 'string';
		return this.guarded('addReaction', valid, () => addReaction(this.reactionsDeps(), articleId, blockKey, accountId, emoji));
	}

	removeReaction(articleId: string, blockKey: string, accountId: string, emoji: string) {
		const valid = isId(articleId) && isId(blockKey) && isId(accountId) && typeof emoji === 'string';
		return this.guarded('removeReaction', valid, () => removeReaction(this.reactionsDeps(), articleId, blockKey, accountId, emoji));
	}

	registerManifest(articleId: string, manifestHash: string, blocks: ManifestBlock[]) {
		const valid = isId(articleId) && isId(manifestHash) && isManifest(blocks);
		return this.guarded('registerManifest', valid, async () => {
			const deps = { db: this.env.REACTIONS_DB, newId: () => crypto.randomUUID(), now: () => new Date().toISOString() };
			return ok({ version: await registerManifest(deps, articleId, manifestHash, blocks) });
		});
	}
}

// No public HTTP API: the Worker is reached only through Service Bindings.
export default {
	fetch() {
		return new Response('Not Found', { status: 404 });
	},
} satisfies ExportedHandler<Env>;
