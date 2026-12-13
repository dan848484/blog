import type { BlockKind } from '@blog/contracts/reactions';

export type ActiveBlockRow = { block_id: string; kind: BlockKind; current_key: string };
export type AliasRow = { block_key: string; block_id: string };

export const findLatestManifest = async (db: D1Database, articleId: string) => {
	return await db
		.prepare(`SELECT version, manifest_hash FROM article_manifests WHERE article_id = ? ORDER BY version DESC LIMIT 1`)
		.bind(articleId)
		.first<{ version: number; manifest_hash: string }>();
};

export const findActiveBlocks = async (db: D1Database, articleId: string) => {
	const result = await db
		.prepare(`SELECT block_id, kind, current_key FROM reactable_blocks WHERE article_id = ? AND status = 'active' ORDER BY position`)
		.bind(articleId)
		.all<ActiveBlockRow>();
	return result.results;
};

// Every key ever registered for a block that is orphaned now.
export const findOrphanedBlockAliases = async (db: D1Database, articleId: string) => {
	const result = await db
		.prepare(
			`SELECT block_keys.block_key, block_keys.block_id
			FROM block_keys
			INNER JOIN reactable_blocks ON reactable_blocks.block_id = block_keys.block_id
			WHERE block_keys.article_id = ?
				AND reactable_blocks.status = 'orphaned'`,
		)
		.bind(articleId)
		.all<AliasRow>();
	return result.results;
};

// The statements are meant for one `db.batch()`: the first one is the version lock (a duplicate version fails the whole batch).
export const insertManifestVersion = (db: D1Database, articleId: string, version: number, manifestHash: string, now: string) =>
	db
		.prepare(`INSERT INTO article_manifests (article_id, version, manifest_hash, created_at) VALUES (?, ?, ?, ?)`)
		.bind(articleId, version, manifestHash, now);

export const insertBlock = (db: D1Database, articleId: string, blockId: string, kind: BlockKind, position: number, key: string, now: string) =>
	db
		.prepare(
			`INSERT INTO reactable_blocks (block_id, article_id, kind, status, position, current_key, created_at, updated_at)
			VALUES (?, ?, ?, 'active', ?, ?, ?, ?)`,
		)
		.bind(blockId, articleId, kind, position, key, now, now);

export const updateBlockActive = (db: D1Database, blockId: string, kind: BlockKind, position: number, key: string, now: string) =>
	db
		.prepare(`UPDATE reactable_blocks SET kind = ?, status = 'active', position = ?, current_key = ?, updated_at = ? WHERE block_id = ?`)
		.bind(kind, position, key, now, blockId);

export const updateBlockOrphaned = (db: D1Database, blockId: string, now: string) =>
	db
		.prepare(`UPDATE reactable_blocks SET status = 'orphaned', position = NULL, current_key = NULL, updated_at = ? WHERE block_id = ?`)
		.bind(now, blockId);

// The block in the current manifest wins when a key was mapped to another block before.
export const upsertBlockKey = (db: D1Database, articleId: string, key: string, blockId: string) =>
	db
		.prepare(
			`INSERT INTO block_keys (article_id, block_key, block_id) VALUES (?, ?, ?)
			ON CONFLICT (article_id, block_key) DO UPDATE SET block_id = excluded.block_id`,
		)
		.bind(articleId, key, blockId);
