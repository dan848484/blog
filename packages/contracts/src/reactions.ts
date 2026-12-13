// The RPC contract of the reactions Worker (entrypoint `Reactions`). Types only.
// Design: docs/design-doc/20261018_line_reactions/index.md

export type BlockKind = 'paragraph' | 'heading' | 'list_item' | 'image' | 'carousel';

// A reactable block as the blog's build lists it: `key` is the build-time block key.
export type ManifestBlock = { key: string; kind: BlockKind };

// Expected failures only. Bugs and outages are thrown and reach the caller as a rejected promise.
export type ReactionsErrorCode =
	| 'caller_not_allowed' // props.caller is not allowed to call this method
	| 'invalid_argument'; // wrong type, empty, too long or too many

// Same shape as the account contract's `AccountResult`, without a message.
export type ReactionsResult<T> = { ok: true; value: T } | { ok: false; error: { code: ReactionsErrorCode } };

export interface ReactionsRpc {
	// Records the blog's block list for an article and aligns it with the blocks stored so far,
	// so that reactions follow the content. Registering the hash that is already current changes nothing.
	registerManifest(articleId: string, manifestHash: string, blocks: ManifestBlock[]): Promise<ReactionsResult<{ version: number }>>;
}
