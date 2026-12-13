// The RPC contract of the reactions Worker (entrypoint `Reactions`). Types only.
// Design: docs/design-doc/20261018_line_reactions/index.md

export type BlockKind = 'paragraph' | 'heading' | 'list_item' | 'image' | 'carousel';

// A reactable block as the blog's build lists it: `key` is the build-time block key.
export type ManifestBlock = { key: string; kind: BlockKind };

// A person who reacted. `unavailable` means the account service could not be asked (shown as a neutral placeholder);
// `deleted` covers deleted and unknown accounts (shown as "Deleted user").
export type Participant = { accountId: string; displayName: string | null; status: 'active' | 'deleted' | 'unavailable' };

// `participants` are the first three accounts to use the emoji, oldest first.
export type ReactionGroup = { emoji: string; count: number; reactedByViewer: boolean; participants: Participant[] };

// Only blocks with at least one reaction are listed. `blockKey` is the key in the current manifest.
export type BlockReactions = { blockKey: string; groups: ReactionGroup[] };

// `unknown`: the account service could not be asked, so the add button should be disabled.
export type ViewerState = 'anonymous' | 'onboarding' | 'active' | 'suspended' | 'deleted' | 'unknown';

// Expected failures only. Bugs and outages are thrown and reach the caller as a rejected promise.
export type ReactionsErrorCode =
	| 'caller_not_allowed' // props.caller is not allowed to call this method
	| 'invalid_argument' // wrong type, empty, too long or too many
	| 'manifest_required' // the article's manifest with this hash is not registered yet
	| 'block_not_found' // the block key is unknown, or the block is orphaned
	| 'invalid_emoji' // not exactly one emoji
	| 'emoji_limit_reached' // the account already has 5 different emoji on the block
	| 'account_not_active' // the account may not react (onboarding, suspended, deleted or unknown)
	| 'rate_limited'
	| 'accounts_unavailable'; // the account service could not be asked

// Same shape as the account contract's `AccountResult`, without a message.
export type ReactionsResult<T> = { ok: true; value: T } | { ok: false; error: { code: ReactionsErrorCode } };

export interface ReactionsRpc {
	// `manifestHash` is the hash of the blog's own build. `viewerAccountId` is null when nobody is signed in.
	getArticleReactions(
		articleId: string,
		manifestHash: string,
		viewerAccountId: string | null,
	): Promise<ReactionsResult<{ blocks: BlockReactions[]; viewer: { state: ViewerState } }>>;

	// Adds the account's emoji to a block (a no-op if it is there). The account ID comes from the blog's session check.
	// Returns the block as it is after the write.
	addReaction(articleId: string, blockKey: string, accountId: string, emoji: string): Promise<ReactionsResult<BlockReactions>>;
	// Removes it (a no-op if it is not there).
	removeReaction(articleId: string, blockKey: string, accountId: string, emoji: string): Promise<ReactionsResult<BlockReactions>>;
	// Records the blog's block list for an article and aligns it with the blocks stored so far,
	// so that reactions follow the content. Registering the hash that is already current changes nothing.
	registerManifest(articleId: string, manifestHash: string, blocks: ManifestBlock[]): Promise<ReactionsResult<{ version: number }>>;
}
