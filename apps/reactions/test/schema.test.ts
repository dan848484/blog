import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';

describe('reactions schema', () => {
	beforeEach(async () => {
		await env.REACTIONS_DB.prepare('DELETE FROM reactions').run();
	});

	it('creates the four tables from the migration', async () => {
		const { results } = await env.REACTIONS_DB.prepare(
			`SELECT name FROM sqlite_master
			WHERE type = 'table' AND name IN ('article_manifests', 'reactable_blocks', 'block_keys', 'reactions')
			ORDER BY name`,
		).all<{ name: string }>();
		expect(results.map((row) => row.name)).toEqual(['article_manifests', 'block_keys', 'reactable_blocks', 'reactions']);
	});

	it('allows several emoji per account per block but not the same emoji twice', async () => {
		const insert = (emoji: string) =>
			env.REACTIONS_DB.prepare(`INSERT INTO reactions (block_id, account_id, emoji, created_at) VALUES ('b1', 'a1', ?, '2026-12-14T00:00:00Z')`).bind(emoji).run();
		await insert('👍');
		await insert('🎉');
		await expect(insert('👍')).rejects.toThrow();
	});
});
