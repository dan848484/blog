import type { ManifestBlock, ReactionsResult } from '@blog/contracts/reactions';
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';

const blog = env.RPC_AS_BLOG;

const unwrap = <T>(result: ReactionsResult<T>) => {
	if (!result.ok) {
		throw new Error(`expected ok, got ${result.error.code}`);
	}
	return result.value;
};

const expectFailure = (result: ReactionsResult<unknown>, code: string) => {
	expect(result.ok).toBe(false);
	if (!result.ok) {
		expect(result.error.code).toBe(code);
	}
};

const paragraphs = (...keys: string[]): ManifestBlock[] => keys.map((key) => ({ key, kind: 'paragraph' }));

const countOf = (block: { groups: { emoji: string; count: number }[] }, emoji: string) => block.groups.find((group) => group.emoji === emoji)?.count ?? 0;

const storedReactions = async () => (await env.REACTIONS_DB.prepare(`SELECT count(*) AS total FROM reactions`).first<{ total: number }>())!.total;

describe('addReaction and removeReaction', () => {
	beforeEach(async () => {
		await env.REACTIONS_DB.batch(['reactions', 'block_keys', 'reactable_blocks', 'article_manifests'].map((table) => env.REACTIONS_DB.prepare(`DELETE FROM ${table}`)));
		unwrap(await blog.registerManifest('article-1', 'h1', paragraphs('a:0', 'b:0')));
	});

	it('adds a reaction, is idempotent, and removes it', async () => {
		const first = unwrap(await blog.addReaction('article-1', 'a:0', 'active-1', '👍'));
		expect(first.blockKey).toBe('a:0');
		expect(first.groups).toEqual([
			{
				emoji: '👍',
				count: 1,
				reactedByViewer: true,
				participants: [{ accountId: 'active-1', displayName: 'Name of active-1', status: 'active' }],
			},
		]);

		// The same call again changes nothing.
		expect(unwrap(await blog.addReaction('article-1', 'a:0', 'active-1', '👍'))).toEqual(first);
		expect(await storedReactions()).toBe(1);

		// Another account adds the same emoji, then the first one removes theirs.
		expect(countOf(unwrap(await blog.addReaction('article-1', 'a:0', 'active-2', '👍')), '👍')).toBe(2);
		const afterRemove = unwrap(await blog.removeReaction('article-1', 'a:0', 'active-1', '👍'));
		expect(afterRemove.groups).toMatchObject([{ emoji: '👍', count: 1, reactedByViewer: false }]);

		// Removing again, and removing the last one, are fine.
		unwrap(await blog.removeReaction('article-1', 'a:0', 'active-1', '👍'));
		expect(unwrap(await blog.removeReaction('article-1', 'a:0', 'active-2', '👍')).groups).toEqual([]);
		expect(await storedReactions()).toBe(0);
	});

	it('lets an account use up to five different emoji on a block, and still re-add one of them', async () => {
		for (const emoji of ['👍', '❤️', '😂', '😮', '🎉']) {
			unwrap(await blog.addReaction('article-1', 'a:0', 'active-3', emoji));
		}
		expectFailure(await blog.addReaction('article-1', 'a:0', 'active-3', '🙏'), 'emoji_limit_reached');
		// Re-adding an emoji that is already there is not "a sixth".
		unwrap(await blog.addReaction('article-1', 'a:0', 'active-3', '🎉'));
		// Another block has its own count, and another account its own.
		unwrap(await blog.addReaction('article-1', 'b:0', 'active-3', '🙏'));
		unwrap(await blog.addReaction('article-1', 'a:0', 'active-4', '🙏'));
		// After a removal there is room again.
		unwrap(await blog.removeReaction('article-1', 'a:0', 'active-3', '👍'));
		unwrap(await blog.addReaction('article-1', 'a:0', 'active-3', '🙏'));
		// active-3: 5 on "a:0" and 1 on "b:0"; active-4: 1.
		expect(await storedReactions()).toBe(7);
	});

	it('refuses accounts that may not react, and fails closed when the account service is down', async () => {
		for (const accountId of ['onboarding-1', 'suspended-1', 'deleted-1', 'missing-1']) {
			expectFailure(await blog.addReaction('article-1', 'a:0', accountId, '👍'), 'account_not_active');
			expectFailure(await blog.removeReaction('article-1', 'a:0', accountId, '👍'), 'account_not_active');
		}
		expectFailure(await blog.addReaction('article-1', 'a:0', 'throw-1', '👍'), 'accounts_unavailable');
		expectFailure(await blog.addReaction('article-1', 'a:0', 'fail-1', '👍'), 'accounts_unavailable');
		expect(await storedReactions()).toBe(0);
	});

	it('rejects unknown blocks, orphaned blocks and bad emoji, and accepts an old key of a block', async () => {
		expectFailure(await blog.addReaction('article-1', 'nope:0', 'active-5', '👍'), 'block_not_found');
		expectFailure(await blog.addReaction('unknown-article', 'a:0', 'active-5', '👍'), 'block_not_found');
		expectFailure(await blog.addReaction('article-1', 'a:0', 'active-5', 'a'), 'invalid_emoji');
		expectFailure(await blog.addReaction('article-1', 'a:0', 'active-5', '👍👍'), 'invalid_emoji');
		expectFailure(await blog.addReaction('article-1', 'a:0', 'active-5', ':dan-wave:'), 'invalid_emoji');

		// "a:0" is edited into "a2:0" and "b:0" is removed.
		unwrap(await blog.registerManifest('article-1', 'h2', paragraphs('a2:0')));
		expectFailure(await blog.addReaction('article-1', 'b:0', 'active-5', '👍'), 'block_not_found');
		// A reader who still holds the old page writes with the old key; the answer uses the current key.
		expect(unwrap(await blog.addReaction('article-1', 'a:0', 'active-5', '👍')).blockKey).toBe('a2:0');
	});

	it('limits writes per account and rejects other callers', async () => {
		let lastResult: ReactionsResult<unknown> | undefined;
		for (let attempt = 0; attempt < 31; attempt++) {
			lastResult = await blog.addReaction('article-1', 'a:0', 'active-6', '👍');
		}
		expectFailure(lastResult!, 'rate_limited');
		// Another account is not affected.
		unwrap(await blog.addReaction('article-1', 'a:0', 'active-7', '👍'));

		expectFailure(await env.RPC_AS_OTHER.addReaction('article-1', 'a:0', 'active-8', '👍'), 'caller_not_allowed');
		expectFailure(await env.RPC_NO_PROPS.removeReaction('article-1', 'a:0', 'active-8', '👍'), 'caller_not_allowed');
		expectFailure(await blog.addReaction('article-1', 'a:0', '', '👍'), 'invalid_argument');
	});
});
