export type ArticleReactionRow = {
	block_id: string;
	current_key: string;
	account_id: string;
	emoji: string;
	created_at: string;
};

export type BlockReactionRow = { account_id: string; emoji: string; created_at: string };

// The reactions of the blocks that are in the article's current manifest, in article order.
export const findArticleReactions = async (db: D1Database, articleId: string) => {
	const result = await db
		.prepare(
			`SELECT reactable_blocks.block_id, reactable_blocks.current_key, reactions.account_id, reactions.emoji, reactions.created_at
			FROM reactable_blocks
			INNER JOIN reactions ON reactions.block_id = reactable_blocks.block_id
			WHERE reactable_blocks.article_id = ?
				AND reactable_blocks.status = 'active'
			ORDER BY reactable_blocks.position`,
		)
		.bind(articleId)
		.all<ArticleReactionRow>();
	return result.results;
};

export const findBlockReactions = async (db: D1Database, blockId: string) => {
	const result = await db.prepare(`SELECT account_id, emoji, created_at FROM reactions WHERE block_id = ?`).bind(blockId).all<BlockReactionRow>();
	return result.results;
};

// Resolves any key ever registered for the article (the current one or an older alias) to its block, if the block is still active.
export const findActiveBlockByKey = async (db: D1Database, articleId: string, blockKey: string) => {
	return await db
		.prepare(
			`SELECT reactable_blocks.block_id, reactable_blocks.current_key
			FROM block_keys
			INNER JOIN reactable_blocks ON reactable_blocks.block_id = block_keys.block_id
			WHERE block_keys.article_id = ?
				AND block_keys.block_key = ?
				AND reactable_blocks.status = 'active'`,
		)
		.bind(articleId, blockKey)
		.first<{ block_id: string; current_key: string }>();
};

export const reactionExists = async (db: D1Database, blockId: string, accountId: string, emoji: string) => {
	const row = await db
		.prepare(`SELECT 1 AS found FROM reactions WHERE block_id = ? AND account_id = ? AND emoji = ?`)
		.bind(blockId, accountId, emoji)
		.first();
	return row !== null;
};

// The limit is checked in the same statement as the insert, so it holds under concurrent writes.
// Returns false when nothing was inserted: the emoji is already there, or the account is at the limit.
export const insertReactionUnderLimit = async (db: D1Database, blockId: string, accountId: string, emoji: string, now: string, limit: number) => {
	const result = await db
		.prepare(
			`INSERT OR IGNORE INTO reactions (block_id, account_id, emoji, created_at)
			SELECT ?1, ?2, ?3, ?4
			WHERE (SELECT count(*) FROM reactions WHERE block_id = ?1 AND account_id = ?2) < ?5`,
		)
		.bind(blockId, accountId, emoji, now, limit)
		.run();
	return result.meta.changes > 0;
};

export const deleteReaction = async (db: D1Database, blockId: string, accountId: string, emoji: string) => {
	await db.prepare(`DELETE FROM reactions WHERE block_id = ? AND account_id = ? AND emoji = ?`).bind(blockId, accountId, emoji).run();
};
