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

type BlockRow = { block_id: string; status: string; position: number | null; current_key: string | null };

const blocksOf = async (articleId: string) => {
	const { results } = await env.REACTIONS_DB.prepare(
		`SELECT block_id, status, position, current_key FROM reactable_blocks WHERE article_id = ? ORDER BY position IS NULL, position, block_id`,
	)
		.bind(articleId)
		.all<BlockRow>();
	return results;
};

const idOfKey = async (articleId: string, key: string) =>
	(await env.REACTIONS_DB.prepare(`SELECT block_id FROM block_keys WHERE article_id = ? AND block_key = ?`).bind(articleId, key).first<{ block_id: string }>())
		?.block_id;

describe('registerManifest', () => {
	beforeEach(async () => {
		// The migrations are applied once in setupFiles; only the rows are reset between tests.
		await env.REACTIONS_DB.batch(['reactions', 'block_keys', 'reactable_blocks', 'article_manifests'].map((table) => env.REACTIONS_DB.prepare(`DELETE FROM ${table}`)));
	});

	it('registers the first manifest and does nothing when the same hash is registered again', async () => {
		expect(unwrap(await blog.registerManifest('article-1', 'hash-1', paragraphs('a:0', 'b:0')))).toEqual({ version: 1 });
		const first = await blocksOf('article-1');
		expect(first.map((block) => [block.status, block.position, block.current_key])).toEqual([
			['active', 0, 'a:0'],
			['active', 1, 'b:0'],
		]);

		expect(unwrap(await blog.registerManifest('article-1', 'hash-1', paragraphs('a:0', 'b:0')))).toEqual({ version: 1 });
		expect(await blocksOf('article-1')).toEqual(first);
	});

	it('keeps the block_id of an edited block and orphans a removed one', async () => {
		unwrap(await blog.registerManifest('article-2', 'h1', paragraphs('a:0', 'b:0', 'c:0')));
		const idA = await idOfKey('article-2', 'a:0');
		const idB = await idOfKey('article-2', 'b:0');
		const idC = await idOfKey('article-2', 'c:0');

		// b is edited into b2 and c is removed.
		expect(unwrap(await blog.registerManifest('article-2', 'h2', paragraphs('a:0', 'b2:0')))).toEqual({ version: 2 });
		expect(await idOfKey('article-2', 'b2:0')).toBe(idB);
		// The old key still points at the same block (alias).
		expect(await idOfKey('article-2', 'b:0')).toBe(idB);

		const rows = new Map((await blocksOf('article-2')).map((row) => [row.block_id, row]));
		expect(rows.get(idA!)).toMatchObject({ status: 'active', position: 0, current_key: 'a:0' });
		expect(rows.get(idB!)).toMatchObject({ status: 'active', position: 1, current_key: 'b2:0' });
		expect(rows.get(idC!)).toMatchObject({ status: 'orphaned', position: null, current_key: null });
	});

	it('brings a removed block back when its old key returns', async () => {
		unwrap(await blog.registerManifest('article-3', 'h1', paragraphs('a:0', 'b:0')));
		const idB = await idOfKey('article-3', 'b:0');
		unwrap(await blog.registerManifest('article-3', 'h2', paragraphs('a:0')));
		expect((await blocksOf('article-3')).find((row) => row.block_id === idB)?.status).toBe('orphaned');

		unwrap(await blog.registerManifest('article-3', 'h3', paragraphs('a:0', 'b:0')));
		expect(await idOfKey('article-3', 'b:0')).toBe(idB);
		expect((await blocksOf('article-3')).find((row) => row.block_id === idB)).toMatchObject({ status: 'active', position: 1, current_key: 'b:0' });
		expect(await blocksOf('article-3')).toHaveLength(2);
	});

	it('survives two readers registering the same manifest at the same time', async () => {
		const results = await Promise.all([
			blog.registerManifest('article-4', 'h1', paragraphs('a:0', 'b:0')),
			blog.registerManifest('article-4', 'h1', paragraphs('a:0', 'b:0')),
		]);
		expect(results.map(unwrap)).toEqual([{ version: 1 }, { version: 1 }]);
		expect(await blocksOf('article-4')).toHaveLength(2);
	});

	it('rejects bad arguments and callers other than the blog', async () => {
		expectFailure(await blog.registerManifest('', 'h', paragraphs('a:0')), 'invalid_argument');
		expectFailure(await blog.registerManifest('article-5', 'h', paragraphs('a:0', 'a:0')), 'invalid_argument');
		expectFailure(await blog.registerManifest('article-5', 'h', [{ key: 'a:0', kind: 'table' as never }]), 'invalid_argument');
		expectFailure(await blog.registerManifest('article-5', 'h', paragraphs(...Array.from({ length: 501 }, (_, index) => `k:${index}`))), 'invalid_argument');
		expectFailure(await env.RPC_AS_OTHER.registerManifest('article-5', 'h', paragraphs('a:0')), 'caller_not_allowed');
		expectFailure(await env.RPC_NO_PROPS.registerManifest('article-5', 'h', paragraphs('a:0')), 'caller_not_allowed');
		expect(await blocksOf('article-5')).toEqual([]);
	});
});
