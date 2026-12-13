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

// Writes arrive in a later slice, so the tests put the reactions in the table directly.
let clock = 0;
const react = async (articleId: string, blockKey: string, accountId: string, emoji: string) => {
	const block = await env.REACTIONS_DB.prepare(`SELECT block_id FROM block_keys WHERE article_id = ? AND block_key = ?`)
		.bind(articleId, blockKey)
		.first<{ block_id: string }>();
	const createdAt = new Date(Date.UTC(2026, 11, 14, 0, 0, ++clock)).toISOString();
	await env.REACTIONS_DB.prepare(`INSERT INTO reactions (block_id, account_id, emoji, created_at) VALUES (?, ?, ?, ?)`)
		.bind(block!.block_id, accountId, emoji, createdAt)
		.run();
};

describe('getArticleReactions', () => {
	beforeEach(async () => {
		await env.REACTIONS_DB.batch(['reactions', 'block_keys', 'reactable_blocks', 'article_manifests'].map((table) => env.REACTIONS_DB.prepare(`DELETE FROM ${table}`)));
	});

	it('asks for the manifest first, then returns an empty article', async () => {
		expectFailure(await blog.getArticleReactions('article-1', 'h1', null), 'manifest_required');
		unwrap(await blog.registerManifest('article-1', 'h1', paragraphs('a:0', 'b:0')));
		// A hash the Worker has not registered (a newer deploy of the blog) also asks for the manifest.
		expectFailure(await blog.getArticleReactions('article-1', 'h2', null), 'manifest_required');
		expect(unwrap(await blog.getArticleReactions('article-1', 'h1', null))).toEqual({ blocks: [], viewer: { state: 'anonymous' } });
	});

	it('returns counts, the first three participants, names and the viewer state', async () => {
		unwrap(await blog.registerManifest('article-2', 'h1', paragraphs('a:0', 'b:0')));
		for (const accountId of ['active-1', 'active-2', 'suspended-3', 'active-4']) {
			await react('article-2', 'b:0', accountId, '👍');
		}
		await react('article-2', 'b:0', 'active-2', '🎉');
		await react('article-2', 'a:0', 'active-1', '❤️');

		const { blocks, viewer } = unwrap(await blog.getArticleReactions('article-2', 'h1', 'active-4'));
		expect(viewer).toEqual({ state: 'active' });
		// Article order, and only blocks that have reactions.
		expect(blocks.map((block) => block.blockKey)).toEqual(['a:0', 'b:0']);

		const thumbs = blocks[1].groups.find((group) => group.emoji === '👍')!;
		expect(thumbs.count).toBe(4);
		expect(thumbs.reactedByViewer).toBe(true);
		expect(thumbs.participants).toEqual([
			{ accountId: 'active-1', displayName: 'Name of active-1', status: 'active' },
			{ accountId: 'active-2', displayName: 'Name of active-2', status: 'active' },
			{ accountId: 'suspended-3', displayName: 'Name of suspended-3', status: 'active' },
		]);
		const party = blocks[1].groups.find((group) => group.emoji === '🎉')!;
		expect(party).toMatchObject({ count: 1, reactedByViewer: false });
	});

	it('shows deleted and unknown accounts as deleted and reports the viewer state', async () => {
		unwrap(await blog.registerManifest('article-3', 'h1', paragraphs('a:0')));
		await react('article-3', 'a:0', 'deleted-1', '👍');
		await react('article-3', 'a:0', 'missing-1', '👍');

		const { blocks, viewer } = unwrap(await blog.getArticleReactions('article-3', 'h1', 'onboarding-9'));
		expect(blocks[0].groups[0].participants).toEqual([
			{ accountId: 'deleted-1', displayName: null, status: 'deleted' },
			{ accountId: 'missing-1', displayName: null, status: 'deleted' },
		]);
		expect(viewer).toEqual({ state: 'onboarding' });
	});

	it('still returns counts when the account service fails', async () => {
		unwrap(await blog.registerManifest('article-4', 'h1', paragraphs('a:0')));
		await react('article-4', 'a:0', 'active-1', '👍');
		await react('article-4', 'a:0', 'throw-1', '👍');

		const thrown = unwrap(await blog.getArticleReactions('article-4', 'h1', 'active-1'));
		expect(thrown.blocks[0].groups[0]).toMatchObject({ count: 2, reactedByViewer: true });
		expect(thrown.blocks[0].groups[0].participants.map((participant) => participant.status)).toEqual(['unavailable', 'unavailable']);
		expect(thrown.viewer).toEqual({ state: 'unknown' });

		// The same for an answer that is not ok.
		await react('article-4', 'a:0', 'fail-1', '🎉');
		expect(unwrap(await blog.getArticleReactions('article-4', 'h1', null)).blocks[0].groups[1].participants[0].status).toBe('unavailable');
	});

	it('does not show reactions of orphaned blocks and rejects other callers', async () => {
		unwrap(await blog.registerManifest('article-5', 'h1', paragraphs('a:0', 'b:0')));
		await react('article-5', 'b:0', 'active-1', '👍');
		unwrap(await blog.registerManifest('article-5', 'h2', paragraphs('a:0')));
		expect(unwrap(await blog.getArticleReactions('article-5', 'h2', null)).blocks).toEqual([]);

		expectFailure(await blog.getArticleReactions('', 'h2', null), 'invalid_argument');
		expectFailure(await env.RPC_AS_OTHER.getArticleReactions('article-5', 'h2', null), 'caller_not_allowed');
	});
});
